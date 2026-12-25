import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { ZONES, rectArea, ASSEMBLY } from './zones.js'

// 状态机 work/evac/safe/return，风险那边按分区调 setHazard，解除后 returnAll

export const WORKER_MODELS = [
  { key: 'worker', file: 'worker.glb', label: '普通工人' },
  { key: 'hoe', file: 'worker_hoe.glb', label: '持镐工人' },
  { key: 'plan', file: 'worker_plan.glb', label: '看图工人' },
  { key: 'cement', file: 'worker_cement.glb', label: '搬水泥工人' },
  { key: 'tech', file: 'worker_tech.glb', label: '技术员' },
  { key: 'foreman', file: 'worker_foreman.glb', label: '包工头' },
]

export const MODEL_FILES = WORKER_MODELS.map((m) => m.file)

// 得跟 zones.js 里的 headcount 对上
const ZONE_ALLOC = {
  structure: [['plan', 5], ['worker', 2], ['tech', 2], ['foreman', 1]],
  crane: [['plan', 2], ['worker', 1], ['cement', 1], ['tech', 1]],
  pit: [['hoe', 3], ['cement', 2], ['worker', 1]],
  material: [['hoe', 2], ['cement', 2], ['worker', 1]],
  warehouse: [['worker', 3]],
  camp: [['worker', 4]],
  gate: [['worker', 2], ['foreman', 1]],
}

const WALK_SPEED = 6.0
const ARRIVE_EPS = 0.5
const SLOT_COLS = 6
const SLOT_SPACING = 1.6

const BLEND_TIME = 0.4
// 摆幅 = 基值 + 系数 × 速度
const LEG_AMP_BASE = 0.3
const LEG_AMP_SPEED = 0.085
const ARM_RATIO = 0.75
const ARM_BIAS_BASE = 0.1
const ARM_BIAS_SPEED = 0.045
const LEAN_BASE = 0.03
const LEAN_SPEED = 0.02
const WALK_BOB = 0.055

// 帽子背心随便换色
const HELMET_COLORS = [0xf7c948, 0xffd21e, 0xff7a1a, 0x2f6bff, 0x36c94f, 0xf2f2f2]
const VEST_COLORS = [0xff6a13, 0xffc515, 0xcdf24a, 0x35d0c0, 0xff4d3d]

// 镐柄、水泥袋、图纸这些别乱上色
const TOOL_MATERIAL = /wood|timber|handle|bag|sack|cement|concrete|paper|blueprint|drawing|hoe|clipboard|roll|board/i

// 固定种子，站位可复现
function mulberry32(seed) {
  let a = seed >>> 0
  return function rand() {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// 按面积加权挑矩形，四边各留 1m
function sampleInZone(zone, rand) {
  const rects = zone.rects
  const totalW = rects.reduce((s, r) => s + rectArea(r), 0)
  let pick = rand() * totalW
  let rect = rects[rects.length - 1]
  for (const r of rects) {
    pick -= rectArea(r)
    if (pick <= 0) { rect = r; break }
  }
  const [cx, cz, hx, hz] = rect
  const mx = Math.max(0.2, hx - 1)
  const mz = Math.max(0.2, hz - 1)
  return { x: cx + (rand() * 2 - 1) * mx, z: cz + (rand() * 2 - 1) * mz }
}

// 数量对不上就补 / 截普通工人
function allocationFor(zone) {
  const spec = ZONE_ALLOC[zone.key]
  const out = []
  if (spec) {
    for (const [key, n] of spec) {
      for (let i = 0; i < n; i += 1) out.push(key)
    }
  }
  while (out.length < zone.headcount) out.push('worker')
  out.length = zone.headcount
  return out
}

export class People {
  constructor(viewer, assets) {
    this.viewer = viewer
    this.available = false
    this.warning = ''
    this.workers = []
    this.profiles = {}
    this.time = 0
    this._hazard = new Set()
    this.visible = true
    this.costMs = 0

    this.root = new THREE.Group()
    this.root.name = 'PeopleRoot'
    viewer.scene.add(this.root)

    this._build(assets)
  }

  _build(assets) {
    if (!assets?.clone) {
      this.warning = '模型资源未就绪，人员系统暂不可用'
      console.warn('[People]', this.warning)
      return
    }

    // worker.glb 是必需的，其他模型缺了就退回普通工人
    const bases = {}
    for (const m of WORKER_MODELS) {
      const b = assets.clone(m.file)
      if (b) bases[m.key] = b
    }
    if (!bases.worker) {
      this.warning = 'worker.glb 未加载，人员系统暂不可用'
      console.warn('[People]', this.warning)
      return
    }

    // 每个模型只算一次
    for (const key of Object.keys(bases)) {
      this.profiles[key] = buildProfile(bases[key])
    }

    // 所有工人共用一个顶点色材质，颜色按人烘进几何体，材质数量从几百个降到 1 个
    this.workerMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.85,
      metalness: 0,
      side: THREE.DoubleSide,
      name: 'worker_vertex',
    })

    const rand = mulberry32(20241013)
    let index = 0
    this.modelCount = {}
    for (const zone of ZONES) {
      const alloc = allocationFor(zone)
      for (let i = 0; i < zone.headcount; i += 1) {
        const wantKey = alloc[i]
        const key = bases[wantKey] ? wantKey : 'worker'
        const base = bases[key]
        const prof = this.profiles[key]

        const obj = base.clone(true)
        obj.name = `工人 ${index + 1}`
        const p = sampleInZone(zone, rand)
        obj.position.set(p.x, 0, p.z) // 原点在脚下，y=0 就是地面
        obj.rotation.y = rand() * Math.PI * 2
        obj.traverse((o) => {
          if (!o.isMesh) return
          o.castShadow = true
          o.receiveShadow = true
        })
        const mats = mergeWorkerMeshes(obj, rand, this.workerMaterial)
        obj.visible = this.visible
        this.root.add(obj)

        // 克隆完节点名还在，按名字捞
        let body = null
        let legL = null
        let legR = null
        let armL = null
        let armR = null
        if (prof.haveLimbs) {
          obj.traverse((o) => {
            switch (o.name) {
              case 'Worker_Body': body = o; break
              case 'Worker_LegL': legL = o; break
              case 'Worker_LegR': legR = o; break
              case 'Worker_ArmL': armL = o; break
              case 'Worker_ArmR': armR = o; break
              default: break
            }
          })
        }
        const haveLimbs = prof.haveLimbs && !!(body && legL && legR && armL && armR)

        this.workers.push({
          obj,
          prof,
          haveLimbs,
          body, legL, legR, armL, armR,
          modelKey: key,
          home: new THREE.Vector3(p.x, 0, p.z),
          homeZone: zone.key,
          state: 'work',
          target: new THREE.Vector3(p.x, 0, p.z),
          phase: rand() * Math.PI * 2,  // 相位错开，免得齐步走
          phase0: rand() * Math.PI * 2,
          bobSpeed: 1.0 + rand() * 0.7,
          speed: 0,
          blend: 0, // 0=站 1=走
          mats,
        })
        this.modelCount[key] = (this.modelCount[key] || 0) + 1
        index += 1
      }
    }

    this.workers.forEach((w, i) => { w.slot = this._slotFor(i) })
    this.available = true
  }

  get total() {
    return this.workers.length
  }

  _slotFor(i) {
    const col = i % SLOT_COLS
    const row = Math.floor(i / SLOT_COLS)
    const rows = Math.ceil(this.total / SLOT_COLS) || 1
    const x = ASSEMBLY.x - ((SLOT_COLS - 1) * SLOT_SPACING) / 2 + col * SLOT_SPACING
    const z = ASSEMBLY.z - ((rows - 1) * SLOT_SPACING) / 2 + row * SLOT_SPACING
    return new THREE.Vector3(x, 0, z)
  }

  // 传 'all' 就整场撤
  setHazard(zoneKeys) {
    const all = zoneKeys === 'all'
    this._hazard = new Set(all ? ZONES.map((z) => z.key) : zoneKeys)
    for (const w of this.workers) {
      const hit = all || this._hazard.has(w.homeZone)
      if (hit && (w.state === 'work' || w.state === 'return')) {
        w.state = 'evac'
        w.target.copy(w.slot)
      }
    }
  }

  returnAll() {
    this._hazard.clear()
    for (const w of this.workers) {
      if (w.state === 'evac' || w.state === 'safe') {
        w.state = 'return'
        w.target.copy(w.home)
      }
    }
  }

  reset() {
    this._hazard.clear()
    this.setVisible(true)
    for (const w of this.workers) {
      w.state = 'work'
      w.target.copy(w.home)
      w.obj.position.copy(w.home)
      w.obj.position.y = 0
      w.speed = 0
      w.blend = 0
    }
  }

  // 只动显隐，统计照旧按真实状态
  setVisible(visible) {
    this.visible = !!visible
    for (const w of this.workers) w.obj.visible = this.visible
    return this.visible
  }

  toggleVisible() {
    return this.setVisible(!this.visible)
  }

  update(dt) {
    if (!this.available) return
    const t0 = performance.now()
    this.time += dt
    const t = this.time
    const speedK = 1 - Math.exp(-dt / 0.12)

    for (let i = 0; i < this.workers.length; i += 1) {
      const w = this.workers[i]
      const pos = w.obj.position
      const moving = w.state === 'evac' || w.state === 'return'
      let inst = 0

      if (moving) {
        const dx = w.target.x - pos.x
        const dz = w.target.z - pos.z
        const dist = Math.hypot(dx, dz)
        if (dist < ARRIVE_EPS) {
          pos.x = w.target.x
          pos.z = w.target.z
          w.state = w.state === 'evac' ? 'safe' : 'work'
        } else {
          const step = Math.min(dist, WALK_SPEED * dt * (0.9 + 0.2 * Math.sin(t * 2 + w.phase0)))
          const px = pos.x
          const pz = pos.z
          pos.x += (dx / dist) * step
          pos.z += (dz / dist) * step
          // 模型正面朝 +X，yaw 按这个算
          const yaw = Math.atan2(-dz, dx)
          w.obj.rotation.y = lerpAngle(w.obj.rotation.y, yaw, 1 - Math.exp(-dt * 8))
          if (dt > 0) inst = Math.hypot(pos.x - px, pos.z - pz) / dt
        }
      }

      w.speed += (inst - w.speed) * speedK

      const targetB = moving ? 1 : 0
      if (w.blend < targetB) w.blend = Math.min(targetB, w.blend + dt / BLEND_TIME)
      else if (w.blend > targetB) w.blend = Math.max(targetB, w.blend - dt / BLEND_TIME)
      const b = w.blend * w.blend * (3 - 2 * w.blend)
      const idle = 1 - b

      // 步频按 速度/步幅 推，脚基本不打滑
      const ampFull = LEG_AMP_BASE + LEG_AMP_SPEED * w.speed
      const stride = Math.max(0.35, 2 * w.prof.legLen * Math.sin(Math.min(1.3, ampFull)))
      const omega = Math.PI * (w.speed / stride)
      w.phase += omega * dt

      if (w.haveLimbs) {
        const s = Math.sin(w.phase)
        const legAmp = ampFull * b
        const armAmp = legAmp * ARM_RATIO
        const bias = (ARM_BIAS_BASE + ARM_BIAS_SPEED * w.speed) * b
        const ax = w.prof.swingAxis
        const sg = w.prof.swingSign
        const lx = w.prof.leanAxis
        const ls = w.prof.leanSign
        const r = w.prof.rest

        // 左右腿反相，手臂跟同侧腿反相，走起来再整体前抬
        w.legL.rotation[ax] = r.legL[ax] + sg * legAmp * s + idle * Math.sin(t * 0.8 + w.phase0) * 0.02
        w.legR.rotation[ax] = r.legR[ax] - sg * legAmp * s + idle * Math.sin(t * 0.8 + w.phase0 + 1.7) * 0.02
        w.armL.rotation[ax] = r.armL[ax] + sg * (bias - armAmp * s) + idle * Math.cos(t * 0.7 + w.phase0) * 0.02
        w.armR.rotation[ax] = r.armR[ax] + sg * (bias + armAmp * s) + idle * Math.cos(t * 0.7 + w.phase0 + 1.9) * 0.02

        if (w.body) {
          const lean = (LEAN_BASE + LEAN_SPEED * w.speed) * b
          w.body.rotation[lx] = r.body[lx] + ls * lean + idle * Math.sin(t * 0.6 + w.phase0) * 0.02
        }
      }

      pos.y = Math.sin(t * w.bobSpeed + w.phase0) * 0.012 * idle + Math.abs(Math.sin(w.phase)) * WALK_BOB * b

      if (idle > 0) w.obj.rotation.y += Math.sin(t * 0.35 + w.phase0) * 0.0012 * idle
    }

    this.costMs = this.costMs * 0.9 + (performance.now() - t0) * 0.1
  }

  // 验证脚本读这个数
  benchmark(frames = 120, dt = 1 / 60) {
    if (!this.available) return 0
    const t0 = performance.now()
    for (let i = 0; i < frames; i += 1) this.update(dt)
    return (performance.now() - t0) / frames
  }

  getStats() {
    let working = 0
    let returning = 0
    let evacuating = 0
    let safe = 0
    const zoneCount = new Map(ZONES.map((z) => [z.key, 0]))
    const modelCount = new Map()

    for (const w of this.workers) {
      modelCount.set(w.modelKey, (modelCount.get(w.modelKey) || 0) + 1)
      if (w.state === 'work') {
        working += 1
        zoneCount.set(w.homeZone, (zoneCount.get(w.homeZone) || 0) + 1)
      } else if (w.state === 'return') returning += 1
      else if (w.state === 'evac') evacuating += 1
      else if (w.state === 'safe') safe += 1
    }

    return {
      total: this.total,
      working,
      returning,
      // 在场=正在岗位作业；返岗单独统计，回到岗位后重新计入在场
      onSite: working,
      evacuating,
      evacMoving: evacuating,
      returning,
      safe,
      visible: this.visible,
      zones: ZONES.map((z) => ({ key: z.key, label: z.label, count: zoneCount.get(z.key) || 0 })),
      models: WORKER_MODELS.map((m) => ({ key: m.key, label: m.label, count: modelCount.get(m.key) || 0 })),
    }
  }
}

// 走最短弧
function lerpAngle(a, b, k) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI
  if (d < -Math.PI) d += Math.PI * 2
  return a + d * k
}

// 子节点缺了 haveLimbs=false，就只做整体起伏
function buildProfile(base) {
  const named = {}
  base.traverse((o) => { if (o.name) named[o.name] = o })
  const body = named.Worker_Body || null
  const legL = named.Worker_LegL || null
  const legR = named.Worker_LegR || null
  const armL = named.Worker_ArmL || null
  const armR = named.Worker_ArmR || null
  const haveLimbs = !!(body && legL && legR && armL && armR)

  let swingAxis = 'x'
  let swingSign = 1
  let legLen = 0.85
  if (legL) legLen = measureLeg(legL)

  const facing = detectFacing(base, legL, body)
  if (haveLimbs) {
    const cal = calibrateSwing(legL, facing)
    swingAxis = cal.axis
    swingSign = cal.sign
  }
  // 前倾轴跟朝向垂直，符号按上身前倒为正
  const leanAxis = facing.axis === 'x' ? 'z' : 'x'
  const leanSign = (facing.axis === 'x' ? -1 : 1) * facing.sign

  const rest = {}
  for (const [k, n] of [['body', body], ['legL', legL], ['legR', legR], ['armL', armL], ['armR', armR]]) {
    if (n) rest[k] = { x: n.rotation.x, y: n.rotation.y, z: n.rotation.z }
  }

  return { haveLimbs, swingAxis, swingSign, legLen, leanAxis, leanSign, rest, facing }
}

// 髋到脚底
function measureLeg(legL) {
  const box = new THREE.Box3().setFromObject(legL)
  const hip = new THREE.Vector3()
  legL.getWorldPosition(hip)
  return Math.max(0.4, hip.y - box.min.y)
}

// 用腿的包围盒判朝向，手里的镐和图纸会把躯干撑歪；腿看不出来才退回躯干
function detectFacing(base, legL, body) {
  base.updateMatrixWorld(true)

  if (legL) {
    const box = new THREE.Box3().setFromObject(legL)
    const hip = new THREE.Vector3()
    legL.getWorldPosition(hip)
    const dx = (box.max.x - hip.x) - (hip.x - box.min.x)
    const dz = (box.max.z - hip.z) - (hip.z - box.min.z)
    if (Math.max(Math.abs(dx), Math.abs(dz)) > 0.02) {
      if (Math.abs(dx) >= Math.abs(dz)) return { axis: 'x', sign: dx >= 0 ? 1 : -1 }
      return { axis: 'z', sign: dz >= 0 ? 1 : -1 }
    }
  }

  const box = new THREE.Box3().setFromObject(body || base)
  const sx = box.max.x - box.min.x
  const sz = box.max.z - box.min.z
  const axis = sx <= sz ? 'x' : 'z'
  const sign = box.max[axis] >= -box.min[axis] ? 1 : -1
  return { axis, sign }
}

// X / Z 各试转一下，哪个让脚往前动得多用哪个轴，不写死
function calibrateSwing(legL, facing) {
  legL.updateMatrixWorld(true)
  const rx = legL.rotation.x
  const rz = legL.rotation.z
  legL.rotation.x = 0
  legL.rotation.z = 0
  legL.updateMatrixWorld(true)
  const neutral = boxCenterAxis(legL, facing.axis)

  let best = { axis: 'x', sign: 1, mag: 0 }
  for (const axis of ['x', 'z']) {
    legL.rotation.x = 0
    legL.rotation.z = 0
    legL.rotation[axis] = 0.5
    legL.updateMatrixWorld(true)
    const d = (boxCenterAxis(legL, facing.axis) - neutral) * facing.sign
    if (Math.abs(d) > best.mag) best = { axis, sign: d >= 0 ? 1 : -1, mag: Math.abs(d) }
  }

  legL.rotation.x = rx
  legL.rotation.z = rz
  legL.updateMatrixWorld(true)
  return best
}

function boxCenterAxis(obj, axis) {
  const box = new THREE.Box3().setFromObject(obj)
  return (box.min[axis] + box.max[axis]) / 2
}

// 帽子背心按材质名上色，工具保持原色，其他轻微抖色相
function tintedColor(material, helmet, vest, hueShift) {
  const col = material?.color ? material.color.clone() : new THREE.Color(0xffffff)
  const nm = (material?.name || '').toLowerCase()
  if (/helmet|hat|hard|帽|hazard_yellow/.test(nm)) col.set(helmet)
  else if (/vest|reflect|反光|背心|cloth|shirt|suit|衣|machine_orange/.test(nm)) col.set(vest)
  else if (!TOOL_MATERIAL.test(nm)) {
    const hsl = { h: 0, s: 0, l: 0 }
    col.getHSL(hsl)
    col.setHSL((hsl.h + hueShift + 1) % 1, Math.min(1, hsl.s * 1.05), hsl.l)
  }
  return col
}

// 工人每个肢体节点原本拆成多个材质网格，这里把同一肢体的网格合成 1 个并烘入顶点色，
// 肢体节点（Worker_Body / Worker_LegL …）保留下来给走路动画用
function mergeWorkerMeshes(obj, rand, material) {
  const helmet = HELMET_COLORS[(rand() * HELMET_COLORS.length) | 0]
  const vest = VEST_COLORS[(rand() * VEST_COLORS.length) | 0]
  const hueShift = (rand() - 0.5) * 0.06
  const jobs = []

  obj.traverse((node) => {
    const direct = node.children.filter((c) => c.isMesh)
    if (!direct.length) return
    const geoms = []
    for (const mesh of direct) {
      const srcMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
      if (!srcMat || !mesh.geometry) return
      const col = tintedColor(srcMat, helmet, vest, hueShift)
      const geo = mesh.geometry.clone()
      const count = geo.attributes.position.count
      const colors = new Float32Array(count * 3)
      for (let i = 0; i < count; i += 1) {
        colors[i * 3] = col.r
        colors[i * 3 + 1] = col.g
        colors[i * 3 + 2] = col.b
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
      mesh.updateMatrix()
      geo.applyMatrix4(mesh.matrix)
      geoms.push(geo)
    }
    if (geoms.length !== direct.length) return
    jobs.push({ node, direct, geoms })
  })

  for (const { node, direct, geoms } of jobs) {
    const indexed = geoms.map((g) => !!g.index)
    const list = new Set(indexed).size > 1 ? geoms.map((g) => (g.index ? g.toNonIndexed() : g)) : geoms
    const mergedGeo = list.length === 1 ? list[0] : mergeGeometries(list, false)
    if (!mergedGeo) continue
    if (list.length > 1) for (const g of list) g.dispose?.()
    const mergedMesh = new THREE.Mesh(mergedGeo, material)
    mergedMesh.name = `${node.name}_Merged`
    mergedMesh.castShadow = true
    mergedMesh.receiveShadow = true
    for (const mesh of direct) node.remove(mesh)
    node.add(mergedMesh)
  }
  return []
}
