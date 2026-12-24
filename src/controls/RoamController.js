import * as THREE from 'three'
import { Octree } from 'three/addons/math/Octree.js'
import { Capsule } from 'three/addons/math/Capsule.js'

// 第一人称漫游，碰撞用 Octree + 胶囊体，每帧把胶囊推回去，顺带就贴墙滑行了

// 重力比真实值大点，手感更跟脚
const GRAVITY = 26
const EYE_HEIGHT = 1.62
// 胶囊总高，要能过 1.88m 净高的门洞
const CAPSULE_HEIGHT = 1.70
const PLAYER_RADIUS = 0.35
// 相机在胶囊上端球心之上一点，所以单独加个偏移
const CAM_OFFSET = EYE_HEIGHT - (CAPSULE_HEIGHT - PLAYER_RADIUS)
// 空中的水平加速度小很多
const ACCEL_GROUND = 34
const ACCEL_AIR = 8
const SPRINT_SCALE = 1.9
// rad/px
const LOOK_SENSITIVITY = 0.0022
const MAX_HORIZONTAL_SPEED = 22
// 留点余量，别到万向锁
const PITCH_LIMIT = Math.PI / 2 - 0.06
// 起跳速度，约能跳起 1.9m
const JUMP_SPEED = 9.9
// 台阶自动抬脚高度，门槛、楼梯踏步都在这个范围内
const STEP_HEIGHT = 0.42
// 贴地检测的往下探测距离
const GROUND_PROBE = 0.06
// 漫游范围：整片街区（到最外一圈马路内侧），再往外只是远景
const ROAM_BOUND = 232
// 场地模型自己铺到 ±55，范围外按街区地面高度兜底
const SITE_HALF = 55
const OUTER_GROUND_Y = -0.1
// 碰撞空间网格的格子边长，3m 时查询和建表都够快
const GRID_CELL = 3
// 这些模型面数极高、又都是实心块，碰撞直接用包围盒代替
const PROXY_SOURCES = new Set([
  'dump_truck.glb',
  'mixer_truck.glb',
  'excavator.glb',
  'green_belt.glb',
])

export class RoamController {
  // siteRoot 拿去建碰撞，city 提供街区楼体的外轮廓，spawn 是出生点，yaw 0 朝 -Z
  constructor(viewer, { siteRoot, city, spawn = [0, 0.5, 0], yaw = 0, onStateChange } = {}) {
    this.viewer = viewer
    this.camera = viewer.camera
    this.domElement = viewer.renderer.domElement
    this.onStateChange = onStateChange

    this.active = false
    this.onFloor = false
    this.keys = Object.create(null)
    this.velocity = new THREE.Vector3()
    this.yaw = yaw
    this.pitch = 0
    this.savedView = null
    // 几个复用的临时向量，省得每帧新建
    this._snap = new THREE.Vector3()

    this.spawn = new THREE.Vector3(spawn[0], spawn[1], spawn[2])
    this.capsule = new Capsule(
      new THREE.Vector3(),
      new THREE.Vector3(),
      PLAYER_RADIUS
    )

    const world = buildCollisionWorld(siteRoot, city)
    this.octree = world.octree
    // 街区楼体不进空间网格，逐帧拿二维矩形推一下就行
    this.blockers = world.blockers

    // 存成实例属性，dispose 时才删得干净
    this._onKeyDown = (e) => this.handleKey(e, true)
    this._onKeyUp = (e) => this.handleKey(e, false)
    this._onMouseMove = (e) => this.handleMouseMove(e)
    this._onPointerLockChange = () => this.onStateChange?.(this)

    window.addEventListener('keydown', this._onKeyDown)
    window.addEventListener('keyup', this._onKeyUp)
    document.addEventListener('mousemove', this._onMouseMove)
    document.addEventListener('pointerlockchange', this._onPointerLockChange)
  }

  get isLocked() {
    return document.pointerLockElement === this.domElement
  }

  enter() {
    if (this.active) return
    this.active = true

    // 记一下俯瞰视角，退出好还原
    this.savedView = {
      position: this.camera.position.clone(),
      target: this.viewer.controls.target.clone(),
    }
    this.viewer.controls.enabled = false
    this.camera.rotation.order = 'YXZ'

    this.respawn()
    this.lockPointer()
    this.onStateChange?.(this)
  }

  exit() {
    if (!this.active) return
    this.active = false

    this.unlockPointer()
    this.viewer.controls.enabled = true

    if (this.savedView) {
      this.camera.position.copy(this.savedView.position)
      this.viewer.controls.target.copy(this.savedView.target)
      this.viewer.controls.update()
    }
    this.onStateChange?.(this)
  }

  respawn() {
    this.velocity.set(0, 0, 0)
    this.capsule.start.set(this.spawn.x, this.spawn.y + PLAYER_RADIUS, this.spawn.z)
    this.capsule.end.set(this.spawn.x, this.spawn.y + CAPSULE_HEIGHT - PLAYER_RADIUS, this.spawn.z)
    this.camera.position.set(this.spawn.x, this.spawn.y + EYE_HEIGHT, this.spawn.z)
    this.camera.rotation.set(this.pitch, this.yaw, 0)
    this._camY = this.capsule.end.y
  }

  lockPointer() {
    if (this.isLocked) return
    // 新版 Chrome 返回 Promise，用户按 Esc 拒绝会 reject，吞掉就行
    const result = this.domElement.requestPointerLock?.()
    if (result && typeof result.catch === 'function') result.catch(() => {})
  }

  unlockPointer() {
    if (this.isLocked) document.exitPointerLock()
  }

  update(dt) {
    if (!this.active) return

    const forward = this.forwardVector()
    const right = this.rightVector()
    const sprint = this.keys.ShiftLeft || this.keys.ShiftRight ? SPRINT_SCALE : 1
    const accel = (this.onFloor ? ACCEL_GROUND : ACCEL_AIR) * sprint * dt

    if (this.keys.KeyW || this.keys.ArrowUp) this.velocity.addScaledVector(forward, accel)
    if (this.keys.KeyS || this.keys.ArrowDown) this.velocity.addScaledVector(forward, -accel)
    if (this.keys.KeyD || this.keys.ArrowRight) this.velocity.addScaledVector(right, accel)
    if (this.keys.KeyA || this.keys.ArrowLeft) this.velocity.addScaledVector(right, -accel)

    // 阻尼+重力；站在地面上不再累加重力，靠阻尼收干速度
    let damping = Math.exp(-4 * dt) - 1
    if (!this.onFloor) {
      this.velocity.y -= GRAVITY * dt
      damping *= 0.1
    }
    this.velocity.addScaledVector(this.velocity, damping)

    const horizontalSpeed = Math.hypot(this.velocity.x, this.velocity.z)
    if (horizontalSpeed > MAX_HORIZONTAL_SPEED) {
      const k = MAX_HORIZONTAL_SPEED / horizontalSpeed
      this.velocity.x *= k
      this.velocity.z *= k
    }

    this.capsule.translate(this._snap.copy(this.velocity).multiplyScalar(dt))
    const beforeX = this.capsule.start.x
    const beforeZ = this.capsule.start.z
    this.resolveCollisions()
    // 被台阶棱挡住时自动抬脚
    this.tryStepUp(this.velocity.x * dt, this.velocity.z * dt,
      this.capsule.start.x - beforeX, this.capsule.start.z - beforeZ)

    // 竖直方向做指数平滑，上下台阶时相机不会一帧一跳
    if (this._camY === undefined) this._camY = this.capsule.end.y
    this._camY += (this.capsule.end.y - this._camY) * (1 - Math.exp(-16 * dt))
    this.camera.position.set(this.capsule.end.x, this._camY + CAM_OFFSET, this.capsule.end.z)
    this.camera.rotation.set(this.pitch, this.yaw, 0)

    if (this.capsule.end.y < -30) this.respawn()
  }

  resolveCollisions() {
    const wasOnFloor = this.onFloor
    const result = this.octree.capsuleIntersect(this.capsule)
    this.onFloor = false

    if (result) {
      this.onFloor = result.normal.y > 0

      if (!this.onFloor) {
        // 撞墙只消掉法向速度，人就会贴着墙滑，而不是被弹开
        this.velocity.addScaledVector(result.normal, -result.normal.dot(this.velocity))
      }
      if (result.depth > 1e-8) {
        this.capsule.translate(this._snap.copy(result.normal).multiplyScalar(result.depth))
      }
    }

    // 街区楼体是二维矩形，单独推一次，不用查网格
    this.pushOutOfBlocks()
    this.clampToRoamBounds()

    if (this.onFloor) {
      // 落地后清掉残余的下落速度，不然会一直往下顶地面
      this.velocity.y = Math.max(this.velocity.y, 0)
      return
    }

    // 刚好贴在面上时求交判不到，往下探一段确认还在地面上。
    // 本来就在地上的探深一点，下楼梯时顺着台阶贴下去，不会一级一级踩空
    if (this.velocity.y > 0) return // 上升中不探，否则刚起跳就被判成落地
    const reach = wasOnFloor ? STEP_HEIGHT : GROUND_PROBE
    this._groundProbe ??= new Capsule(new THREE.Vector3(), new THREE.Vector3(), PLAYER_RADIUS)
    this._groundProbe.start.copy(this.capsule.start)
    this._groundProbe.end.copy(this.capsule.end)
    this._groundProbe.translate(this._snap.set(0, -reach, 0))
    const ground = this.octree.capsuleIntersect(this._groundProbe)
    if (ground && ground.normal.y >= 0.5) {
      // depth 是探下去后被地面吃掉的部分，减掉就是实际离地高度
      const gap = Math.max(0, reach - ground.depth)
      if (gap > 1e-4) this.capsule.translate(this._snap.set(0, -gap, 0))
      this.onFloor = true
      this.velocity.y = 0
      return
    }

    // 场地外面的地面不进碰撞网格，直接按平面接住，掉不出世界
    this.resolveOuterGround()
  }

  // 场地围挡外是一整块平面，按高度兜底，不需要成百上千个三角形
  resolveOuterGround() {
    const x = this.capsule.start.x
    const z = this.capsule.start.z
    // 围挡里面交给场地模型自己的碰撞，基坑等低洼处不会被强行抬上来
    if (Math.abs(x) <= SITE_HALF && Math.abs(z) <= SITE_HALF) return
    const feet = this.capsule.start.y - PLAYER_RADIUS
    if (feet > OUTER_GROUND_Y) return
    this.capsule.translate(this._snap.set(0, OUTER_GROUND_Y - feet, 0))
    this.onFloor = true
    this.velocity.y = 0
  }

  // 把漫游收在图二这片街区里，越界就往回推并消掉向外的速度
  clampToRoamBounds() {
    const limit = ROAM_BOUND
    for (const axis of ['x', 'z']) {
      const p = this.capsule.start[axis]
      let delta = 0
      if (p > limit) delta = limit - p
      else if (p < -limit) delta = -limit - p
      if (delta === 0) continue
      this._snap.set(0, 0, 0)
      this._snap[axis] = delta
      this.capsule.translate(this._snap)
      if (this.velocity[axis] * delta < 0) this.velocity[axis] = 0
    }
  }

  // 街区楼体：绕开八叉树，逐帧做圆-矩形推出，撞上就沿法向滑走
  pushOutOfBlocks() {
    const cx = this.capsule.start.x
    const cz = this.capsule.start.z
    for (const b of this.blockers) {
      const dx = cx - b.x
      const dz = cz - b.z
      if (Math.abs(dx) > b.hw + PLAYER_RADIUS) continue
      if (Math.abs(dz) > b.hd + PLAYER_RADIUS) continue

      // 圆心到矩形最近点的距离，方形外扩后就是外接角上的圆弧
      const qx = Math.max(0, Math.abs(dx) - b.hw)
      const qz = Math.max(0, Math.abs(dz) - b.hd)

      let nx
      let nz
      let depth
      if (qx === 0 && qz === 0) {
        // 已经陷进去了：按较浅的那一侧推出来
        const penX = b.hw - Math.abs(dx) + PLAYER_RADIUS
        const penZ = b.hd - Math.abs(dz) + PLAYER_RADIUS
        if (penX < penZ) {
          nx = dx < 0 ? -1 : 1
          nz = 0
          depth = penX
        } else {
          nx = 0
          nz = dz < 0 ? -1 : 1
          depth = penZ
        }
      } else {
        const dist = Math.hypot(qx, qz)
        depth = PLAYER_RADIUS - dist
        if (depth <= 0) continue
        nx = (dx < 0 ? -qx : qx) / dist
        nz = (dz < 0 ? -qz : qz) / dist
      }

      this.capsule.translate(this._snap.set(nx * depth, 0, nz * depth))
      // 撞墙只消掉法向速度，剩下的分量让人贴着墙走
      const vn = this.velocity.x * nx + this.velocity.z * nz
      if (vn < 0) {
        this.velocity.x -= vn * nx
        this.velocity.z -= vn * nz
      }
    }
  }

  // 被立面卡住时先抬脚再试探落地，只对不超过 STEP_HEIGHT 的台阶生效
  tryStepUp(dx, dz, movedX, movedZ) {
    // 只有站在地上才抬脚，空中蹭到台阶不该往上蹿
    if (!this.onFloor) return
    const wantSq = dx * dx + dz * dz
    if (wantSq < 1e-8) return
    // 实际位移已经接近预期，说明没被挡住
    if (movedX * dx + movedZ * dz > wantSq * 0.4) return

    const len = Math.sqrt(wantSq)
    const ux = dx / len
    const uz = dz / len
    // 只补被挡住的那部分位移，补满了反而会一帧多蹿一截
    const blocked = Math.min(len, Math.max(0.02, len - (movedX * ux + movedZ * uz)))

    // 抬高并往前挪一点，看看上方是否空着
    const probe = new Capsule(
      this.capsule.start.clone(),
      this.capsule.end.clone(),
      PLAYER_RADIUS
    )
    probe.translate(new THREE.Vector3(ux * blocked, STEP_HEIGHT, uz * blocked))
    if (this.octree.capsuleIntersect(probe)) return

    const sx = this.capsule.start.clone()
    const sz = this.capsule.end.clone()

    this.capsule.translate(new THREE.Vector3(0, STEP_HEIGHT, 0))
    this.capsule.translate(new THREE.Vector3(ux * blocked, 0, uz * blocked))

    // 往下找地面，落不到就退回原位，避免顺着墙面一直往上爬
    let hit = null
    for (let i = 0; i < 24; i += 1) {
      hit = this.octree.capsuleIntersect(this.capsule)
      if (hit) break
      this.capsule.translate(new THREE.Vector3(0, -STEP_HEIGHT / 24, 0))
    }

    if (hit) {
      this.capsule.translate(hit.normal.multiplyScalar(hit.depth))
      this.onFloor = hit.normal.y > 0
    } else {
      this.capsule.start.copy(sx)
      this.capsule.end.copy(sz)
    }
  }

  // 只要水平分量，抬头低头不改变走路方向
  forwardVector(target = new THREE.Vector3()) {
    return target.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw))
  }

  rightVector(target = new THREE.Vector3()) {
    return target.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw))
  }

  handleKey(event, pressed) {
    if (!this.active) return
    this.keys[event.code] = pressed

    // 空格起跳，按住不会连跳
    if (pressed && event.code === 'Space' && !event.repeat && this.onFloor) {
      this.velocity.y = JUMP_SPEED
      this.onFloor = false
    }

    // 方向键和空格默认滚页面，漫游时拦掉
    if (pressed && (event.code === 'Space' || event.code.startsWith('Arrow'))) {
      event.preventDefault()
    }
  }

  handleMouseMove(event) {
    if (!this.active || !this.isLocked) return
    this.yaw -= event.movementX * LOOK_SENSITIVITY
    this.pitch -= event.movementY * LOOK_SENSITIVITY
    this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch))
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown)
    window.removeEventListener('keyup', this._onKeyUp)
    document.removeEventListener('mousemove', this._onMouseMove)
    document.removeEventListener('pointerlockchange', this._onPointerLockChange)
  }
}

// 动画门扇不能进碰撞，不然是关门姿态，门口会留一堵看不见的墙
const ANIMATED_LEAVES = new Set([
  'SiteGate_LeafL',
  'SiteGate_LeafR',
  'SiteGate_WingL',
  'SiteGate_WingR',
  'Building4_DoorL',
  'Building4_DoorR',
])

// 均匀空间网格：三角形按自身包围盒挂进覆盖到的格子，查询时只取胶囊压到的格子。
// 不用 three 自带的 Octree：它遇到几十米长的大地板/墙板三角形时会指数级复制节点，
// 场地模型 30 多万面时构建阶段能吃光几个 G 内存，主线程直接卡死
class GridOctree extends Octree {
  constructor(cell) {
    super()
    this.cell = cell
    this.cells = new Map()
  }

  addTriangle(tri) {
    const inv = 1 / this.cell
    const minX = Math.floor(Math.min(tri.a.x, tri.b.x, tri.c.x) * inv)
    const maxX = Math.floor(Math.max(tri.a.x, tri.b.x, tri.c.x) * inv)
    const minY = Math.floor(Math.min(tri.a.y, tri.b.y, tri.c.y) * inv)
    const maxY = Math.floor(Math.max(tri.a.y, tri.b.y, tri.c.y) * inv)
    const minZ = Math.floor(Math.min(tri.a.z, tri.b.z, tri.c.z) * inv)
    const maxZ = Math.floor(Math.max(tri.a.z, tri.b.z, tri.c.z) * inv)
    for (let ix = minX; ix <= maxX; ix += 1) {
      for (let iy = minY; iy <= maxY; iy += 1) {
        for (let iz = minZ; iz <= maxZ; iz += 1) {
          const key = `${ix},${iy},${iz}`
          let bucket = this.cells.get(key)
          if (!bucket) {
            bucket = []
            this.cells.set(key, bucket)
          }
          bucket.push(tri)
        }
      }
    }
    return this
  }

  build() {
    return this
  }

  // 胶囊包着的这几个格子里的三角形就是全部候选
  getCapsuleTriangles(capsule, triangles) {
    const inv = 1 / this.cell
    const r = capsule.radius
    const minX = Math.floor((Math.min(capsule.start.x, capsule.end.x) - r) * inv)
    const maxX = Math.floor((Math.max(capsule.start.x, capsule.end.x) + r) * inv)
    const minY = Math.floor((Math.min(capsule.start.y, capsule.end.y) - r) * inv)
    const maxY = Math.floor((Math.max(capsule.start.y, capsule.end.y) + r) * inv)
    const minZ = Math.floor((Math.min(capsule.start.z, capsule.end.z) - r) * inv)
    const maxZ = Math.floor((Math.max(capsule.start.z, capsule.end.z) + r) * inv)
    const seen = new Set()
    for (let ix = minX; ix <= maxX; ix += 1) {
      for (let iy = minY; iy <= maxY; iy += 1) {
        for (let iz = minZ; iz <= maxZ; iz += 1) {
          const bucket = this.cells.get(`${ix},${iy},${iz}`)
          if (!bucket) continue
          for (const tri of bucket) {
            if (seen.has(tri)) continue
            seen.add(tri)
            triangles.push(tri)
          }
        }
      }
    }
  }
}

// 面数太高的实心模型用定向包围盒挡着就行，细节三角形全跳过
function addBoxProxy(octree, obj) {
  const inv = new THREE.Matrix4().copy(obj.matrixWorld).invert()
  const box = new THREE.Box3().makeEmpty()
  const local = new THREE.Box3()
  const m = new THREE.Matrix4()

  obj.traverse((child) => {
    if (!child.isMesh) return
    child.geometry.computeBoundingBox()
    m.multiplyMatrices(inv, child.matrixWorld)
    local.copy(child.geometry.boundingBox).applyMatrix4(m)
    box.union(local)
  })
  if (box.isEmpty()) return

  const { min, max } = box
  const pts = []
  for (const x of [min.x, max.x]) {
    for (const y of [min.y, max.y]) {
      for (const z of [min.z, max.z]) {
        pts.push(new THREE.Vector3(x, y, z).applyMatrix4(obj.matrixWorld))
      }
    }
  }
  // 角点下标 = (x 取大 ? 4 : 0) + (y 取大 ? 2 : 0) + (z 取大 ? 1 : 0)
  const faces = [
    [0, 1, 3, 2],
    [4, 6, 7, 5],
    [0, 4, 5, 1],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 5, 7, 3],
  ]
  for (const [a, b, c, d] of faces) {
    octree.addTriangle(new THREE.Triangle(pts[a], pts[b], pts[c]))
    octree.addTriangle(new THREE.Triangle(pts[a], pts[c], pts[d]))
  }
}

function addMeshTriangles(octree, mesh) {
  const pos = mesh.geometry?.getAttribute?.('position')
  if (!pos) return
  const idx = mesh.geometry.index
  const matrix = mesh.matrixWorld
  const count = idx ? idx.count : pos.count
  for (let i = 0; i < count; i += 3) {
    const i0 = idx ? idx.getX(i) : i
    const i1 = idx ? idx.getX(i + 1) : i + 1
    const i2 = idx ? idx.getX(i + 2) : i + 2
    const a = new THREE.Vector3().fromBufferAttribute(pos, i0).applyMatrix4(matrix)
    const b = new THREE.Vector3().fromBufferAttribute(pos, i1).applyMatrix4(matrix)
    const c = new THREE.Vector3().fromBufferAttribute(pos, i2).applyMatrix4(matrix)
    octree.addTriangle(new THREE.Triangle(a, b, c))
  }
}

// 场地模型给了几十万面，直接一棵八叉树建会爆内存；这里剔除动画门扇、
// 把高面数车辆换成包围盒，再用均匀网格存放三角形
function buildCollisionWorld(siteRoot, city) {
  const octree = new GridOctree(GRID_CELL)

  if (siteRoot) {
    siteRoot.updateWorldMatrix(true, true)
    const walk = (obj) => {
      if (ANIMATED_LEAVES.has(obj.name)) return
      // 会开走的 2 号翻斗车不生成固定碰撞，免得原地留下隐形障碍
      if (obj.userData?.noCollider || obj.isInstancedMesh) return
      const source = obj.userData?.source
      if (source && PROXY_SOURCES.has(source)) {
        addBoxProxy(octree, obj)
        return
      }
      if (obj.isMesh) addMeshTriangles(octree, obj)
      for (const child of obj.children) walk(child)
    }
    walk(siteRoot)
  }

  // 街区楼体不进空间网格：这些楼都是轴对齐矩形，收成二维清单逐帧推就行
  const blockers = []
  if (city) {
    for (const c of city.colliders) {
      if (Math.abs(c.x) - c.hw > ROAM_BOUND) continue
      if (Math.abs(c.z) - c.hd > ROAM_BOUND) continue
      blockers.push(c)
    }
  }

  return { octree, blockers }
}
