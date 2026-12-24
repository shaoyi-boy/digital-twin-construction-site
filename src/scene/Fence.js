import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// 装配式彩钢围挡，按走向一段段生成；转角同一点只落一根柱，免得两段重叠闪面

const PANEL_W = 3.0 // 立杆中心距，按段长微调，除不尽的误差摊到每块板
const HEIGHT = 2.2 // 压到 2.2m，漫游视线和行走都舒服
const POST = 0.12
const BASE_H = 0.26
const BASE_D = 0.30
const PANEL_BOTTOM = 0.34 // 板子坐在槽钢上
const PANEL_TOP = 2.10
const PANEL_T = 0.06

// 跟 Blender 那边 materials.py 的调色板对齐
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

function box(w, h, d, x, y, z, rotY = 0) {
  const geo = new THREE.BoxGeometry(w, h, d)
  if (rotY) geo.rotateY(rotY)
  geo.translate(x, y, z)
  return geo
}

// 招商贴图，宽高比跟面板一致，字就不会压扁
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

// 招商位整体朝围挡外侧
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

  // 整块牌抬到立柱外表面外面，不然跟围挡板、立柱共面会闪
  const boardZ = 0.095
  const faceZ = 0.128
  const frameZ = 0.135

  const board = new THREE.Mesh(
    new THREE.BoxGeometry(w, h - 0.10, 0.05),
    new THREE.MeshStandardMaterial({ color: 0xf2f0e8, roughness: 0.9, metalness: 0 })
  )
  board.position.set(0, cy, boardZ)
  group.add(board)

  for (const y of [PANEL_TOP - rim / 2, PANEL_BOTTOM + rim / 2]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, rim, 0.06), MATERIALS.blue)
    bar.position.set(0, y, frameZ)
    group.add(bar)
  }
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

// 广告位按板缝对齐，段端和大门缓冲段留空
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

// runs 每项 { from:[x,z], to:[x,z], out?, noAdStart? }；rule 里是 spacing/width/edgeMargin/skipRuns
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
    // 局部 +X 顺走向、+Z 朝围挡外，反解 Y 转角
    const rotY = Math.atan2(-dir.y, dir.x)
    const out = run.out
      ? new THREE.Vector2(run.out[0], run.out[1]).normalize()
      : new THREE.Vector2(-dir.y, dir.x)

    // 广告正面得按外法线单独定，不然西边、北边的会朝场里
    const faceYaw = Math.atan2(out.x, out.y)

    const count = Math.max(1, Math.round(length / PANEL_W))
    const spacing = length / count

    const ads = planBillboards(run, runIndex, length, spacing, count, rule)

    const mid = a.clone().addScaledVector(dir, length / 2)

    add('concreteDark', box(length, BASE_H, BASE_D, mid.x, BASE_H / 2, mid.y, rotY))
    add('steel', box(length, 0.08, 0.20, mid.x, BASE_H + 0.04, mid.y, rotY))

    for (let i = 0; i <= count; i += 1) {
      const t = i * spacing
      const px = a.x + dir.x * t
      const pz = a.y + dir.y * t
      const key = `${Math.round(px * 100)}|${Math.round(pz * 100)}`
      if (postKeys.has(key)) continue
      postKeys.add(key)

      add('steel', box(POST, HEIGHT - BASE_H, POST, px, BASE_H + (HEIGHT - BASE_H) / 2, pz))
      // 柱帽往下压 10mm，别跟柱顶共面
      add('galvanized', box(POST + 0.10, 0.06, POST + 0.10, px, HEIGHT + 0.02, pz))
    }

    const outX = out.x
    const outZ = out.y

    for (let i = 0; i < count; i += 1) {
      if (ads.some((ad) => i >= ad.start && i < ad.end)) continue

      const t0 = i * spacing
      const tc = t0 + spacing / 2
      const cx = a.x + dir.x * tc
      const cz = a.y + dir.y * tc
      const w = spacing - POST // 两头正好顶到柱边
      const panelH = PANEL_TOP - PANEL_BOTTOM

      add('green', box(w, panelH, PANEL_T, cx, (PANEL_BOTTOM + PANEL_TOP) / 2, cz, rotY))

      // 竖楞做压型板的波浪，往板里嵌一点防共面
      for (let k = 1; k <= 6; k += 1) {
        const lx = (k / 7 - 0.5) * (w - 0.12)
        add('blue', box(0.05, panelH - 0.10, 0.04,
          cx + dir.x * lx + outX * (PANEL_T / 2 + 0.005),
          (PANEL_BOTTOM + PANEL_TOP) / 2,
          cz + dir.y * lx + outZ * (PANEL_T / 2 + 0.005),
          rotY))
      }

      for (const y of [PANEL_BOTTOM + 0.06, PANEL_TOP - 0.06]) {
        add('steel', box(w, 0.09, 0.05,
          cx + outX * (PANEL_T / 2 + 0.02), y, cz + outZ * (PANEL_T / 2 + 0.02), rotY))
      }

      add('hazard', box(w - 0.08, 0.20, 0.02,
        cx + outX * (PANEL_T / 2 + 0.035), 0.66, cz + outZ * (PANEL_T / 2 + 0.035), rotY))

      // 压顶跟板顶留 5mm，防闪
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
