import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// 装配式彩钢围挡：沿布置表给的走向连续生成。
// 立柱按实际间距逐根落位，每块板的两端顶到柱边，因此接缝与转角都不会留空；
// 同一点只放一根柱，避免两段在转角处重叠出闪烁。

const PANEL_W = 3.0 // 标准板宽（立柱中心距），实际按段长微调
const HEIGHT = 2.2 // 围挡总高，压低到 2.2m 留出漫游视野与行走空间
const POST = 0.12 // 立柱截面
const BASE_H = 0.26 // 条形基础高
const BASE_D = 0.30 // 条形基础厚
const PANEL_BOTTOM = 0.34 // 板底（坐在槽钢上）
const PANEL_TOP = 2.10 // 板顶（压顶下沿）
const PANEL_T = 0.06 // 板厚

// 与 Blender 端 materials.py 的 sRGB 调色板一致
const COLORS = {
  green: 0x297a5c,
  blue: 0x38619e,
  steel: 0x8f949c,
  galvanized: 0xbdc2c7,
  concreteDark: 0x94948f,
  white: 0xebebdd,
  hazard: 0xebc21f,
}

const MATERIALS = Object.fromEntries(
  Object.entries(COLORS).map(([key, color]) => [
    key,
    new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, name: `fence_${key}` }),
  ])
)

// 几何辅助：先按走向转到世界朝向，再平移到世界位置
function box(w, h, d, x, y, z, rotY = 0) {
  const geo = new THREE.BoxGeometry(w, h, d)
  if (rotY) geo.rotateY(rotY)
  geo.translate(x, y, z)
  return geo
}

// 招商位面板贴图：米白底 + 深蓝招商字样，宽高比与面板一致，文字不会被压扁
// 文字整体略偏右，配合 12m 横幅的横向展开
function makeAdTexture(index) {
  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 256
  const ctx = canvas.getContext('2d')

  ctx.fillStyle = '#f2f0e8'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.strokeStyle = '#d5d3ca'
  ctx.lineWidth = 4
  ctx.strokeRect(14, 14, canvas.width - 28, canvas.height - 28)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const cx = canvas.width * 0.56 // 整体向右展开

  ctx.fillStyle = '#24579e'
  ctx.font = 'bold 96px "Microsoft YaHei", "PingFang SC", sans-serif'
  ctx.fillText('广告招商', cx, 100)

  ctx.fillStyle = '#6d7379'
  ctx.font = 'bold 32px Arial, sans-serif'
  ctx.fillText('ADVERTISING SPACE', cx, 172)

  ctx.fillStyle = '#24579e'
  ctx.font = 'bold 26px "Microsoft YaHei", sans-serif'
  ctx.fillText(`预留位 No.${String(index).padStart(2, '0')}`, cx, 216)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

// 单个招商位：米白底板 + 围挡蓝边框 + 招商贴图，正面朝围挡外侧
function makeBillboard(index, { x, z, rotY, width }) {
  const group = new THREE.Group()
  group.name = `广告招商位 ${index} 号`
  group.userData.source = 'billboard'
  group.userData.label = `广告招商位 ${index} 号`
  group.position.set(x, 0, z)
  group.rotation.y = rotY

  const cy = (PANEL_BOTTOM + PANEL_TOP) / 2
  const h = PANEL_TOP - PANEL_BOTTOM
  const w = width - 0.12
  const rim = 0.09

  // 广告牌整体抬到立柱外表面之外，避免与围挡板、立柱共面闪烁
  const boardZ = 0.095
  const faceZ = 0.128
  const frameZ = 0.135

  const board = new THREE.Mesh(
    new THREE.BoxGeometry(w, h - 0.10, 0.05),
    new THREE.MeshStandardMaterial({ color: 0xf2f0e8, roughness: 0.9, metalness: 0 })
  )
  board.position.set(0, cy, boardZ)
  group.add(board)

  // 上下横框，颜色与围挡压顶一致，避免两种围栏割裂
  for (const y of [PANEL_TOP - rim / 2, PANEL_BOTTOM + rim / 2]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, rim, 0.06), MATERIALS.blue)
    bar.position.set(0, y, frameZ)
    group.add(bar)
  }
  // 左右竖框
  for (const sx of [-1, 1]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(rim, h, 0.06), MATERIALS.blue)
    bar.position.set(sx * (w / 2 + 0.035), cy, frameZ)
    group.add(bar)
  }

  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(w - 0.40, h - 0.34),
    new THREE.MeshStandardMaterial({ map: makeAdTexture(index), roughness: 0.9, metalness: 0 })
  )
  face.position.set(0, cy, faceZ)
  group.add(face)

  group.traverse((child) => {
    if (!child.isMesh) return
    child.castShadow = true
    child.receiveShadow = true
  })
  return group
}

// 按统一规则在一段围挡上排广告位：等间距、对齐板缝、避开段端与大门缓冲段
function planBillboards(run, runIndex, length, spacing, count, rule) {
  if (!rule || (rule.skipRuns || []).includes(runIndex)) return []
  const begin = Math.max(rule.edgeMargin || 0, run.noAdStart || 0)
  const out = []
  for (let off = begin; off + rule.width <= length - 2; off += rule.spacing) {
    const start = Math.round(off / spacing)
    const n = Math.max(1, Math.round(rule.width / spacing))
    if (start + n > count) continue
    out.push({ start, end: start + n })
  }
  return out
}

// runs: [{ from: [x,z], to: [x,z], out?: [nx,nz], noAdStart?: number }]
// rule: { spacing, width, edgeMargin, skipRuns }
export function buildFence(runs, rule = null) {
  const buckets = new Map()
  const add = (key, geo) => {
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(geo)
  }

  const postKeys = new Set()
  const adGroups = []
  let adIndex = 0

  runs.forEach((run, runIndex) => {
    const a = new THREE.Vector2(run.from[0], run.from[1])
    const b = new THREE.Vector2(run.to[0], run.to[1])
    const delta = b.clone().sub(a)
    const length = delta.length()
    if (length < 0.5) return

    const dir = delta.clone().normalize()
    // 令局部 +X 对齐走向、局部 +Z 对齐围挡外侧，反解绕 Y 角
    const rotY = Math.atan2(-dir.y, dir.x)
    const out = run.out
      ? new THREE.Vector2(run.out[0], run.out[1]).normalize()
      : new THREE.Vector2(-dir.y, dir.x)

    // 广告位正面单独按外法线定向：局部 +Z 始终指向场外，
    // 否则西侧、北侧的广告会朝场地内部
    const faceYaw = Math.atan2(out.x, out.y)

    const count = Math.max(1, Math.round(length / PANEL_W))
    const spacing = length / count

    // 广告位对齐到板边界，避免压住立柱
    const ads = planBillboards(run, runIndex, length, spacing, count, rule)

    const mid = a.clone().addScaledVector(dir, length / 2)

    // 通长条形基础 + 底座槽钢，段与段在转角处按端点精确对接
    add('concreteDark', box(length, BASE_H, BASE_D, mid.x, BASE_H / 2, mid.y, rotY))
    add('steel', box(length, 0.08, 0.20, mid.x, BASE_H + 0.04, mid.y, rotY))

    // 立柱：同一点只落一根，转角两段共用
    for (let i = 0; i <= count; i += 1) {
      const t = i * spacing
      const px = a.x + dir.x * t
      const pz = a.y + dir.y * t
      const key = `${Math.round(px * 100)}|${Math.round(pz * 100)}`
      if (postKeys.has(key)) continue
      postKeys.add(key)

      add('steel', box(POST, HEIGHT - BASE_H, POST, px, BASE_H + (HEIGHT - BASE_H) / 2, pz))
      // 柱帽与柱顶交叠 10mm，避免两个面恰好共面产生闪烁
      add('galvanized', box(POST + 0.10, 0.06, POST + 0.10, px, HEIGHT + 0.02, pz))
    }

    const outX = out.x
    const outZ = out.y

    for (let i = 0; i < count; i += 1) {
      // 落在招商位上的板改由广告位对象表现
      if (ads.some((ad) => i >= ad.start && i < ad.end)) continue

      const t0 = i * spacing
      const tc = t0 + spacing / 2
      const cx = a.x + dir.x * tc
      const cz = a.y + dir.y * tc
      const w = spacing - POST // 两端各顶到立柱边
      const panelH = PANEL_TOP - PANEL_BOTTOM

      // 压型彩钢板
      add('green', box(w, panelH, PANEL_T, cx, (PANEL_BOTTOM + PANEL_TOP) / 2, cz, rotY))

      // 密排竖楞，做出压型板波纹（内表面嵌进面板，避免共面闪烁）
      for (let k = 1; k <= 6; k += 1) {
        const lx = (k / 7 - 0.5) * (w - 0.12)
        add('blue', box(0.05, panelH - 0.10, 0.04,
          cx + dir.x * lx + outX * (PANEL_T / 2 + 0.005),
          (PANEL_BOTTOM + PANEL_TOP) / 2,
          cz + dir.y * lx + outZ * (PANEL_T / 2 + 0.005),
          rotY))
      }

      // 上下横梁
      for (const y of [PANEL_BOTTOM + 0.06, PANEL_TOP - 0.06]) {
        add('steel', box(w, 0.09, 0.05,
          cx + outX * (PANEL_T / 2 + 0.02), y, cz + outZ * (PANEL_T / 2 + 0.02), rotY))
      }

      // 反光警示带
      add('hazard', box(w - 0.08, 0.20, 0.02,
        cx + outX * (PANEL_T / 2 + 0.035), 0.66, cz + outZ * (PANEL_T / 2 + 0.035), rotY))

      // 顶部收边压顶（与板顶留 5mm 间隙，避免共面闪烁）
      add('blue', box(w + 0.04, 0.10, 0.20,
        cx + outX * 0.04, HEIGHT - 0.045, cz + outZ * 0.04, rotY))
    }

    for (const ad of ads) {
      const width = (ad.end - ad.start) * spacing
      const tc = (ad.start + ad.end) / 2 * spacing
      adIndex += 1
      adGroups.push(makeBillboard(adIndex, {
        x: a.x + dir.x * tc,
        z: a.y + dir.y * tc,
        rotY: faceYaw,
        width,
      }))
    }
  })

  const group = new THREE.Group()
  group.name = '工地围挡'
  group.userData.source = 'fence.glb'
  group.userData.label = '工地围挡'

  for (const [key, geometries] of buckets) {
    const merged = mergeGeometries(geometries, false)
    geometries.forEach((geo) => geo.dispose())
    if (!merged) continue
    const mesh = new THREE.Mesh(merged, MATERIALS[key])
    mesh.name = `围挡_${key}`
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }

  return { group, billboards: adGroups }
}
