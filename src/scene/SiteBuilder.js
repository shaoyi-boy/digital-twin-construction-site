import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import {
  PLACEMENTS,
  FENCE_RUNS,
  BILLBOARD_RULE,
  LAMP_RUNS,
  LAMP_MODEL,
  LAMP_SPACING,
} from '../config/layout.js'
import { buildFence } from './Fence.js'
import { buildInfoScreen } from './InfoScreen.js'

// 照 layout.js 的表摆模型，围挡和路灯顺着走向铺
export class SiteBuilder {
  constructor(viewer, assets) {
    this.viewer = viewer
    this.assets = assets
    this.objects = []
    this.machines = [] // 能点开的机械
    this.lampKeys = new Set() // 四角灯位去重

    // 都挂 SiteRoot 下面，取包围盒、建碰撞世界都靠它
    this.root = new THREE.Group()
    this.root.name = 'SiteRoot'
    viewer.scene.add(this.root)
  }

  build() {
    for (const item of PLACEMENTS) this.place(item)

    // 东北角宿舍那块不放灯，先把生活区的包围盒记下来
    this.lampExclude = this.objects
      .filter((obj) => obj.userData.source === 'labor_camp.glb')
      .map((obj) => new THREE.Box3().setFromObject(obj))

    const fence = buildFence(FENCE_RUNS, BILLBOARD_RULE)
    this.root.add(fence.group)
    this.objects.push(fence.group)
    for (const ad of fence.billboards) {
      mergeStaticByMaterial(ad)
      this.root.add(ad)
      this.objects.push(ad)
    }

    for (const run of LAMP_RUNS) this.addLampRun(run)

    const infoScreen = buildInfoScreen()
    this.root.add(infoScreen)
    this.objects.push(infoScreen)

    // GLB 里没字体，门楣的字用 CanvasTexture 现画一张贴上去
    const gate = this.objects.find((o) => o.userData.source === 'site_gate.glb')
    if (gate) addGateSignText(gate)

    // 4 号楼门框门扇，BuildingDoor 按节点名接管
    const building4 = this.objects.find((o) => o.userData.source === 'building_frame_plus.glb')
    if (building4) addBuilding4Entrance(building4)

    return this.objects
  }

  place({ file, label, position, rotationY = 0, rotationX = 0, rotationZ = 0,
          scale = null, castShadow = true, interactive = null }) {
    const obj = this.assets.clone(file)
    if (!obj) return null

    obj.name = label
    obj.position.set(position[0], position[1], position[2])
    // rotationX 是侧倾、rotationZ 是俯仰，模型底已经对齐 y=0
    obj.rotation.set(rotationX, rotationY, rotationZ)
    // 土堆按单位尺寸建的，scale 的 x/z 是底半径、y 是堆高
    if (scale) obj.scale.set(scale[0], scale[1], scale[2])
    obj.userData.source = file
    obj.userData.label = label
    if (interactive) obj.userData.interactive = interactive

    applyShadowFlags(obj, castShadow)
    // 场地模型是好几层近乎共面的地面薄片，得定死绘制先后，否则远处会闪
    if (file === 'site_ground.glb') {
      stripStrayLines(obj)
      staggerGroundDepth(obj)
    }
    // 在建楼的外墙、窗框、玻璃好几块图元共用同一个外皮平面，也会互相打架
    if (file.startsWith('building_frame')) staggerFacadeDepth(obj)
    // 静态模型按材质合并：停放车辆等一个模型原本拆成几十个网格，合并外观不变但绘制调用大幅减少
    if (!interactive && shouldMergeStatic(file, label)) mergeStaticByMaterial(obj)
    this.root.add(obj)
    this.objects.push(obj)
    if (interactive) this.machines.push(obj)
    return obj
  }

  // 灯臂朝场里，沿走向等距排
  addLampRun({ from, to }) {
    const a = new THREE.Vector2(from[0], from[1])
    const b = new THREE.Vector2(to[0], to[1])
    const delta = b.clone().sub(a)
    const length = delta.length()
    if (length < 1) return

    const dir = delta.clone().normalize()
    const count = Math.max(1, Math.round(length / LAMP_SPACING))
    const spacing = length / count

    // 法线取指向场地中心的那侧
    let nx = -dir.y
    let nz = dir.x
    const mid = a.clone().addScaledVector(dir, length / 2)
    if (nx * -mid.x + nz * -mid.y < 0) {
      nx = -nx
      nz = -nz
    }
    // 局部 +X 对准法线，反解 Y 转角
    const rotY = Math.atan2(-nz, nx)

    for (let i = 0; i <= count; i += 1) {
      const px = a.x + dir.x * i * spacing
      const pz = a.y + dir.y * i * spacing

      // 转角两段共点，只摆一根
      const key = `${Math.round(px * 100)}|${Math.round(pz * 100)}`
      if (this.lampKeys.has(key)) continue
      this.lampKeys.add(key)

      // 落进生活区的跳过，别让灯杆插进宿舍
      if (this.lampExclude?.some((b) => (
        px > b.min.x && px < b.max.x && pz > b.min.z && pz < b.max.z
      ))) continue

      const obj = this.assets.clone(LAMP_MODEL)
      if (!obj) return

      obj.name = '路灯'
      obj.position.set(px, 0, pz)
      obj.rotation.y = rotY
      obj.userData.source = LAMP_MODEL
      obj.userData.label = '路灯'

      applyShadowFlags(obj, true)
      this.root.add(obj)
      this.objects.push(obj)
    }
  }

  getBounds() {
    this.root.updateMatrixWorld(true)
    const box = new THREE.Box3()
    for (const obj of this.objects) box.expandByObject(obj)
    return box
  }
}

function applyShadowFlags(obj, castShadow) {
  obj.traverse((child) => {
    if (!child.isMesh) return
    child.castShadow = castShadow
    child.receiveShadow = true
  })
}

// 这些模型内部节点有动画或被其它模块单独接管，不能压平
const NO_STATIC_MERGE = new Set([
  'site_gate.glb',
  'tower_crane.glb',
  'building_frame_plus.glb',
  'site_ground.glb',
])

function shouldMergeStatic(file, label) {
  if (NO_STATIC_MERGE.has(file)) return false
  // 2 号翻斗车会开动，轮子节点要单独旋转
  if (file === 'dump_truck.glb' && label === '自卸翻斗车 2 号（停放）') return false
  return true
}

// 把一个静态对象里的网格按材质合并；网格减得不多就保持原样
function mergeStaticByMaterial(obj) {
  obj.updateMatrixWorld(true)
  const rootInv = new THREE.Matrix4().copy(obj.matrixWorld).invert()
  const meshes = []
  let castShadow = false
  let receiveShadow = false
  obj.traverse((child) => {
    if (!child.isMesh || !child.geometry) return
    meshes.push(child)
    if (child.castShadow) castShadow = true
    if (child.receiveShadow) receiveShadow = true
  })
  if (meshes.length < 4) return

  const groups = new Map()
  for (const mesh of meshes) {
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    if (!mat || Array.isArray(mesh.material)) return // 多材质网格少，遇到就放弃合并
    const key = mat.uuid
    if (!groups.has(key)) groups.set(key, { material: mat, geoms: [] })
    const rel = new THREE.Matrix4().multiplyMatrices(rootInv, mesh.matrixWorld)
    const geo = mesh.geometry.clone()
    geo.applyMatrix4(rel)
    groups.get(key).geoms.push(geo)
  }
  // 至少省下 2 次绘制才值得合并
  if (meshes.length - groups.size < 2) {
    for (const g of groups.values()) for (const geo of g.geoms) geo.dispose()
    return
  }

  const merged = []
  for (const group of groups.values()) {
    const geoms = normalizeMergeGeometries(group.geoms)
    if (!geoms) {
      for (const g of merged) g.geometry.dispose?.()
      return
    }
    const geo = geoms.length === 1 ? geoms[0] : mergeGeometries(geoms, false)
    if (!geo) {
      for (const g of merged) g.geometry.dispose?.()
      return
    }
    if (geoms.length > 1) for (const g of geoms) g.dispose?.()
    const mesh = new THREE.Mesh(geo, group.material)
    mesh.name = `${obj.name}_merged`
    mesh.castShadow = castShadow
    mesh.receiveShadow = receiveShadow
    merged.push(mesh)
  }
  if (!merged.length) return

  for (const child of [...obj.children]) obj.remove(child)
  for (const mesh of merged) obj.add(mesh)
}

// glTF 里同一模型的不同图元可能有的带 uv、有的不带；这些材质都没有贴图，去掉不一致的属性即可
function normalizeMergeGeometries(geoms) {
  if (geoms.length === 1) return geoms
  const keySets = new Set(geoms.map((g) => Object.keys(g.attributes).sort().join(',')))
  if (keySets.size > 1) {
    const common = Object.keys(geoms[0].attributes).filter((k) => geoms.every((g) => g.attributes[k]))
    if (!common.includes('position')) return null
    for (const g of geoms) {
      for (const k of Object.keys(g.attributes)) {
        if (!common.includes(k)) g.deleteAttribute(k)
      }
    }
  }
  const indexed = geoms.map((g) => !!g.index)
  if (new Set(indexed).size > 1) {
    return geoms.map((g) => (g.index ? g.toNonIndexed() : g))
  }
  return geoms
}

// site_ground.glb 的地面由好几层薄片叠出来，层高只差几厘米，还有上下交叠的，
// 远处深度精度不够就会一块块闪。按层高排序给递增的 polygonOffset，把先后顺序钉死。
// 场地中央横着一对多余的路边线（模型自带，压在混凝土场地上，底下没有沥青），
// 直接从 line_white 里剔掉这两个长条，其余标线（虚线、场内道路边线）保留
function stripStrayLines(obj) {
  obj.traverse((child) => {
    if (!child.isMesh) return
    const mat = Array.isArray(child.material) ? child.material[0] : child.material
    if (mat?.name !== 'line_white') return

    const geo = child.geometry
    const pos = geo.attributes.position
    const src = geo.index
    const count = src ? src.count : pos.count
    const keep = []

    for (let i = 0; i < count; i += 3) {
      const a = src ? src.getX(i) : i
      const b = src ? src.getX(i + 1) : i + 1
      const c = src ? src.getX(i + 2) : i + 2

      const zs = [pos.getZ(a), pos.getZ(b), pos.getZ(c)]
      const xs = [pos.getX(a), pos.getX(b), pos.getX(c)]
      const zMin = Math.min(...zs)
      const zMax = Math.max(...zs)
      const xMin = Math.min(...xs)
      const xMax = Math.max(...xs)

      const stray = xMin > -35.7 && xMax < 13.2
        && ((zMin > -23.5 && zMax < -23.2) || (zMin > -27.8 && zMax < -27.5))

      if (!stray) keep.push(a, b, c)
    }

    const trimmed = geo.clone()
    trimmed.setIndex(keep)
    trimmed.computeBoundingBox()
    trimmed.computeBoundingSphere()
    geo.dispose()
    child.geometry = trimmed
  })
}

function staggerGroundDepth(obj) {
  const layers = []
  obj.traverse((child) => {
    if (!child.isMesh) return
    child.geometry.computeBoundingBox()
    const bb = child.geometry.boundingBox
    layers.push({
      mesh: child,
      top: bb.max.y,
      area: (bb.max.x - bb.min.x) * (bb.max.z - bb.min.z),
    })
  })
  // 顶面高的压在上面；顶面一样高时小块叠在大块上（小的铺装叠在整片场地上）
  layers.sort((a, b) => a.top - b.top || b.area - a.area)

  layers.forEach((layer, i) => {
    const mats = (Array.isArray(layer.mesh.material) ? layer.mesh.material : [layer.mesh.material])
      .map((m) => {
        const mat = m.clone()
        mat.polygonOffset = true
        mat.polygonOffsetFactor = -(i + 1)
        mat.polygonOffsetUnits = -(i + 1) * 2
        return mat
      })
    layer.mesh.material = Array.isArray(layer.mesh.material) ? mats : mats[0]
  })
}

// 在建楼的外立面由好几块图元拼出来，外墙、窗框、玻璃有几处刚好落在同一个外皮平面上，
// 同一深度上谁先画谁后画由驱动决定，镜头一动就闪。按材质给一组递增的 polygonOffset，
// 把层次钉死：玻璃在最后面，墙板其次，干挂石材/黄色警示条再次，钢构和栏杆在最前面。
const FACADE_ORDER = {
  glass: 1,
  glazing: 1,
  concrete: 2,
  concrete_new: 2,
  wall_white: 2,
  wall_gray: 2,
  brick: 3,
  wood: 3,
  net_green: 3,
  paint_red: 3,
  rebar: 4,
  stone: 5,
  hazard_yellow: 5,
  galvanized: 6,
  steel_gray: 6,
  door_gray: 6,
  board_blue: 6,
  rail_black: 7,
  line_white: 7,
  lamp_red: 7,
}

function staggerFacadeDepth(obj) {
  obj.traverse((child) => {
    if (!child.isMesh) return
    const list = Array.isArray(child.material) ? child.material : [child.material]
    const mats = list.map((m) => {
      const rank = FACADE_ORDER[m.name] ?? 3
      const mat = m.clone()
      mat.polygonOffset = true
      mat.polygonOffsetFactor = -rank * 2
      mat.polygonOffsetUnits = -rank * 4
      return mat
    })
    child.material = Array.isArray(child.material) ? mats : mats[0]
  })
}

// 楼栋局部 X 0~18、Z -18~0，南立面在 Z=0，门放进 6~12 柱跨，避开窗洞
function addBuilding4Entrance(obj) {
  if (obj.getObjectByName('Building4_Entrance')) return

  const group = new THREE.Group()
  group.name = 'Building4_Entrance'

  // 平台标高 0.6，门从平台面起算，不然下截会被台阶埋了
  const baseY = 0.6
  const cx = 9.0
  const doorW = 3.0
  const doorH = 2.0
  const half = doorW / 2
  const zFrame = -0.13

  const frameMat = new THREE.MeshStandardMaterial({ color: 0x6b737a, roughness: 0.65, metalness: 0.25 })
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x38619e, roughness: 0.55, metalness: 0.2 })
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x9fc8da, roughness: 0.15, metalness: 0, transparent: true, opacity: 0.35, side: THREE.DoubleSide,
  })
  const handleMat = new THREE.MeshStandardMaterial({ color: 0xbdc2c7, roughness: 0.35, metalness: 0.7 })

  const box = (mat, w, h, d, x, y, z, parent = group) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }

  box(frameMat, 0.12, doorH, 0.14, cx - half - 0.06, baseY + doorH / 2, zFrame)
  box(frameMat, 0.12, doorH, 0.14, cx + half + 0.06, baseY + doorH / 2, zFrame)
  box(frameMat, doorW + 0.24, 0.12, 0.14, cx, baseY + doorH - 0.06, zFrame)
  box(frameMat, doorW + 0.24, 0.06, 0.26, cx, baseY + 0.03, zFrame)
  // 踏步补门框底到平台的高差
  box(frameMat, doorW + 0.5, 0.36, 0.5, cx, 0.42, -0.02)

  const leafW = doorW / 2 - 0.015
  const leafH = doorH - 0.08
  const zLeaf = -0.15

  const makeLeaf = (name, hingeX, dir) => {
    const g = new THREE.Group()
    g.name = name
    g.position.set(hingeX, 0, zLeaf)

    const x0 = dir > 0 ? 0.04 : -leafW + 0.04
    const x1 = x0 + leafW - 0.08
    const cxl = (x0 + x1) / 2

    box(leafMat, leafW, 0.08, 0.06, cxl, baseY + leafH - 0.04, 0, g)
    box(leafMat, leafW, 0.08, 0.06, cxl, baseY + 0.04, 0, g)
    box(leafMat, 0.08, leafH, 0.06, x0 + 0.04, baseY + leafH / 2, 0, g)
    box(leafMat, 0.08, leafH, 0.06, x1 - 0.04, baseY + leafH / 2, 0, g)
    box(leafMat, leafW - 0.16, 0.06, 0.06, cxl, baseY + leafH * 0.45, 0, g)
    box(glassMat, leafW - 0.22, leafH - 0.24, 0.02, cxl, baseY + leafH / 2, 0, g)
    box(handleMat, 0.04, 0.28, 0.04, dir > 0 ? x1 - 0.12 : x0 + 0.12, baseY + 1.05, 0.05, g)

    return g
  }

  group.add(makeLeaf('Building4_DoorL', cx - half, 1))
  group.add(makeLeaf('Building4_DoorR', cx + half, -1))

  obj.add(group)
}

// 蓝底和铝框是 GLB 自带的，字得自己画
function addGateSignText(gate) {
  if (gate.getObjectByName('GateSignText')) return

  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#f2f6fa'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold 112px "Microsoft YaHei", "PingFang SC", sans-serif'
  ctx.fillText('安全文明施工 · 品质筑造未来', 1024, 132)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8

  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(9.5, 1.02),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
  )
  mesh.name = 'GateSignText'
  // 蓝板在模型局部 z=0、朝场外 +Z，往前挪 15mm 防共面闪
  mesh.position.set(0, 5.06, 0.135)
  gate.add(mesh)
}
