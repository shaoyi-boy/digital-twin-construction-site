// 绿化带：草坪 + 路缘石 + 修剪绿篱 + 乔木 + 灌木丛 + 花坛 + 长凳
// 用 three 在 Node 端直接生成 GLB（本机没有 Blender）。
// 坐标沿用场景世界坐标，Y 向上：x ∈ [-54.2, -44.6]，z 被东西主路分成南北两段。

import * as THREE from 'three'
import { Part, exportGLB, meshCount } from './glb-kit.mjs'

const X0 = -54.2
const X1 = -44.6
const CX = (X0 + X1) / 2
const W = X1 - X0
const TOP = 0.16 // 草坪顶标高

// 南北两段绿化带（z 范围）
const SEGMENTS = [
  [-51.4, 32.0],
  [42.0, 53.6],
]

// 固定种子的伪随机，保证每次生成结果一致
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rnd = mulberry32(20261020)
const jit = (a) => (rnd() * 2 - 1) * a

// 草坪、缘石、封边
function buildBase(p, z0, z1) {
  const len = z1 - z0
  const cz = (z0 + z1) / 2
  p.box([W, TOP, len], [CX, TOP / 2, cz], null, 'grass')
  // 临路缘石
  p.box([0.30, 0.30, len], [X1 - 0.15, 0.15, cz], null, 'concrete')
  // 两端封边
  for (const z of [z0 + 0.15, z1 - 0.15]) {
    p.box([W, 0.30, 0.30], [CX, 0.15, z], null, 'concrete')
  }
  // 靠围墙侧矮挡边
  p.box([0.22, 0.20, len], [X0 + 0.11, 0.10, cz], null, 'concrete_dark')
}

// 修剪绿篱：按 1~1.5m 分段，高度略有起伏，接缝留 2cm
function buildHedge(p, z0, z1) {
  const hx = X1 - 0.62
  let z = z0 + 0.6
  while (z < z1 - 0.7) {
    const seg = Math.min(1.0 + rnd() * 0.55, z1 - 0.6 - z)
    const h = 0.80 + rnd() * 0.14
    p.box([0.60, h, seg], [hx + jit(0.02), TOP + h / 2, z + seg / 2], null, 'hedge')
    // 顶面压一道浅色叶层，远看有修剪过的层次
    p.box([0.54, 0.07, seg * 0.96], [hx, TOP + h - 0.02, z + seg / 2], null, 'leaf_mid')
    z += seg + 0.02
  }
}

// 一棵乔木：两段带弯的树干 + 3~4 根主枝 + 深中浅三色树冠
function tree(p, x, z, h) {
  const bendX = jit(0.10)
  const bendZ = jit(0.10)
  const h1 = h * 0.30
  const h2 = h * 0.25
  const r0 = 0.15 * (0.85 + rnd() * 0.3)

  const p0 = [x, TOP - 0.04, z]
  const p1 = [x + bendX, TOP + h1, z + bendZ]
  const p2 = [x + bendX * 1.8, TOP + h1 + h2, z + bendZ * 1.8]
  p.taper(p0, p1, r0, r0 * 0.8, 'tree_trunk', 7)
  p.taper(p1, p2, r0 * 0.8, r0 * 0.58, 'tree_trunk', 7)

  const crownR = h * (0.29 + rnd() * 0.05)
  const top = TOP + h1 + h2

  // 主枝：从树干上部向外斜伸，末端托起树冠
  const nb = 3 + (rnd() > 0.45 ? 1 : 0)
  const tips = []
  for (let i = 0; i < nb; i += 1) {
    const ang = (i / nb) * Math.PI * 2 + jit(0.45)
    const len = crownR * (1.0 + rnd() * 0.3)
    const rise = 0.55 + rnd() * 0.3
    const startY = top - h2 * (0.15 + rnd() * 0.35)
    const tip = [
      p2[0] + Math.cos(ang) * len * 0.82,
      startY + len * rise,
      p2[2] + Math.sin(ang) * len * 0.82,
    ]
    p.taper([p2[0] + Math.cos(ang) * 0.05, startY, p2[2] + Math.sin(ang) * 0.05],
      tip, r0 * 0.40, r0 * 0.15, 'tree_trunk', 5)
    tips.push(tip)
  }

  // 树冠：一个主球压住树干，枝端各一团，下缘再补两团深色
  p.blob(crownR, [p2[0], top + crownR * 0.55, p2[2]], [1, 0.82, 1], 'leaf_mid', 1, 0.16)
  tips.forEach((t, i) => {
    const r = crownR * (0.50 + rnd() * 0.22)
    p.blob(r, [t[0], t[1] + r * 0.35, t[2]], [1, 0.86, 1],
      ['leaf_light', 'leaf_mid', 'leaf_deep'][i % 3], 1, 0.2)
  })
  for (let i = 0; i < 2; i += 1) {
    const ang = rnd() * Math.PI * 2
    const rr = crownR * (0.40 + rnd() * 0.12)
    p.blob(rr, [
      p2[0] + Math.cos(ang) * crownR * 0.6,
      top + crownR * 0.22,
      p2[2] + Math.sin(ang) * crownR * 0.6,
    ], [1, 0.78, 1], 'leaf_deep', 1, 0.18)
  }
}

// 灌木丛：一簇三五团，互相压叠
function shrubCluster(p, x, z, n) {
  for (let i = 0; i < n; i += 1) {
    const r = 0.34 + rnd() * 0.30
    const ox = jit(0.55)
    const oz = jit(0.55)
    p.blob(r, [x + ox, TOP + r * 0.55, z + oz], [1, 0.72, 1],
      ['leaf_deep', 'leaf_mid', 'leaf_light'][Math.floor(rnd() * 3)], 0, 0.22)
  }
}

// 花坛（长方形，石材围边）
function flowerBedRect(p, x, z, lenZ, widX) {
  const rim = 0.16
  const h = 0.36
  const y0 = TOP

  p.box([widX, h, rim], [x, y0 + h / 2, z - lenZ / 2 + rim / 2], null, 'stone')
  p.box([widX, h, rim], [x, y0 + h / 2, z + lenZ / 2 - rim / 2], null, 'stone')
  p.box([rim, h, lenZ - rim * 2], [x - widX / 2 + rim / 2, y0 + h / 2, z], null, 'stone')
  p.box([rim, h, lenZ - rim * 2], [x + widX / 2 - rim / 2, y0 + h / 2, z], null, 'stone')

  // 种植土，低于石沿 6cm
  p.box([widX - rim * 2, 0.26, lenZ - rim * 2], [x, y0 + 0.13, z], null, 'soil')

  // 花丛：4 个色块随机分布，每块 5~7 株小花
  const colors = ['flower_red', 'flower_gold', 'flower_pink', 'flower_white']
  const base = Math.floor(rnd() * colors.length)
  for (let k = 0; k < 4; k += 1) {
    const bx = x + jit(widX / 2 - 0.36)
    const bz = z + jit(lenZ / 2 - 0.36)
    const col = colors[(base + k) % colors.length]
    for (let i = 0; i < 6; i += 1) {
      const r = 0.075 + rnd() * 0.045
      p.blob(r, [bx + jit(0.30), y0 + 0.36 + rnd() * 0.05, bz + jit(0.30)],
        [1, 0.78, 1], col, 0)
    }
    for (let i = 0; i < 2; i += 1) {
      p.blob(0.13 + rnd() * 0.05, [bx + jit(0.34), y0 + 0.31, bz + jit(0.34)],
        [1, 0.6, 1], 'leaf_mid', 0)
    }
  }
}

// 长凳：钢架 + 木条座面与靠背，座面朝东（+X，面向马路），直接落在草坪上
function bench(p, x, z) {
  const y0 = TOP

  for (const dz of [-0.82, 0.82]) {
    // 前后腿
    p.box([0.07, 0.40, 0.07], [x + 0.16, y0 + 0.20, z + dz], null, 'rail_black')
    p.box([0.07, 0.40, 0.07], [x - 0.20, y0 + 0.20, z + dz], null, 'rail_black')
    // 座面横梁
    p.box([0.50, 0.05, 0.06], [x - 0.02, y0 + 0.37, z + dz], null, 'rail_black')
    // 靠背立柱，略微后仰
    p.box([0.06, 0.62, 0.06], [x - 0.30, y0 + 0.62, z + dz], [0, 0, 0.10], 'rail_black')
  }

  // 座板 4 条
  for (let i = 0; i < 4; i += 1) {
    p.box([0.105, 0.045, 1.86], [x - 0.22 + i * 0.115, y0 + 0.41, z], null, 'wood')
  }
  // 靠背 3 条
  for (let i = 0; i < 3; i += 1) {
    p.box([0.05, 0.10, 1.86], [x - 0.33 - i * 0.028, y0 + 0.55 + i * 0.17, z], null, 'wood')
  }
}

// 一段绿化带：草坪基底 + 绿篱 + 乔木 + 灌木 + 长凳，withBed 控制是否留一处花坛
function plantSegment(p, z0, z1, withBed) {
  buildBase(p, z0, z1)
  buildHedge(p, z0, z1)

  const nodes = []
  const trees = []
  const benches = []

  // 花坛整条绿化带只留一两个
  if (withBed) {
    const bz = z0 + (z1 - z0) * (0.3 + rnd() * 0.4)
    const bx = -47.0 + jit(0.2)
    const lenZ = 2.5 + rnd() * 0.6
    flowerBedRect(p, bx, bz, lenZ, 1.7)
    nodes.push({ x: bx, z: bz, r: lenZ / 2 + 0.9 })
  }

  const free = (x, z, r) => nodes.every((n) => Math.hypot(x - n.x, z - n.z) > n.r + r)
  const nearTree = (x, z, r) => trees.some(([tx, tz]) => Math.hypot(x - tx, z - tz) < r)

  const addTree = (x, z, h, minGap = 1.1) => {
    if (!free(x, z, 0.4)) return false
    if (nearTree(x, z, minGap)) return false
    tree(p, x, z, h)
    trees.push([x, z])
    return true
  }

  // 长凳：间距 8~12m，沿绿篱内侧一路排开
  let bz = z0 + 3.0 + rnd() * 2
  while (bz < z1 - 3.0) {
    const bx = -47.0 + jit(0.35)
    if (free(bx, bz, 1.2)) {
      bench(p, bx, bz)
      benches.push([bx, bz])
      nodes.push({ x: bx, z: bz, r: 1.4 })
    }
    bz += 8 + rnd() * 4
  }

  // 乔木：西侧成簇散布，簇内 1~3 株紧挨，簇间留出不等的空档
  let z = z0 + 1.6
  while (z < z1 - 1.6) {
    const n = 1 + Math.floor(rnd() * 3)
    const cx = -50.2 + jit(1.4)
    for (let i = 0; i < n; i += 1) {
      const tz = z + jit(1.8)
      if (tz < z0 + 1.2 || tz > z1 - 1.2) continue
      addTree(cx + jit(1.2), tz, 3.2 + rnd() * 1.8, 1.0)
    }
    z += 3.0 + rnd() * 3.0
  }

  // 东侧靠绿篱一带单独补一排，填掉原来空着的右半边
  z = z0 + 1.8 + rnd() * 2
  while (z < z1 - 1.8) {
    const tz = z + jit(1.1)
    if (tz > z0 + 1.0 && tz < z1 - 1.0) {
      addTree(-47.9 + rnd() * 1.7, tz, 2.8 + rnd() * 1.4, 1.0)
    }
    z += 3.6 + rnd() * 3.2
  }

  // 靠围墙的大树，和上面的簇错开
  z = z0 + 2.4 + rnd() * 2.5
  while (z < z1 - 2.4) {
    addTree(-52.2 + jit(0.3), z, 3.5 + rnd() * 1.2, 1.0)
    z += 5.0 + rnd() * 3.0
  }

  // 每张长凳背后补一棵遮阴树，凳前不挡视线
  for (const [bx, bz] of benches) {
    addTree(bx - 2.1 + jit(0.2), bz + jit(0.8), 3.6 + rnd() * 1.2, 0.9)
  }

  // 灌木：多数聚在乔木脚下，其余随机撒在空地上
  for (const [tx, tz] of trees) {
    if (rnd() > 0.85) continue
    shrubCluster(p, tx + jit(0.9), tz + jit(0.9), 1 + Math.floor(rnd() * 3))
  }
  const nShrub = Math.round((z1 - z0) / 1.8)
  for (let i = 0; i < nShrub; i += 1) {
    const sx = -53.2 + rnd() * 7.0
    const sz = z0 + 1.2 + rnd() * (z1 - z0 - 2.4)
    if (!free(sx, sz, 0.7)) continue
    shrubCluster(p, sx, sz, 2 + Math.floor(rnd() * 3))
  }

  return trees.length
}

async function main() {
  const p = new Part('GreenBelt')
  // 两段各留一处花坛，整条绿化带一共两个
  let treeCount = 0
  for (const [z0, z1] of SEGMENTS) treeCount += plantSegment(p, z0, z1, true)

  const root = new THREE.Group()
  root.name = 'GreenBeltRoot'
  root.add(p.build())

  const out = 'public/models/green_belt.glb'
  const bytes = await exportGLB(root, out)
  const box = new THREE.Box3().setFromObject(root)
  const stats = meshCount(root)
  console.log('写入', out, `${(bytes / 1024).toFixed(1)} KB`)
  console.log('乔木', treeCount, '棵')
  console.log('包围盒 min', box.min.toArray().map((v) => +v.toFixed(2)),
    'max', box.max.toArray().map((v) => +v.toFixed(2)))
  console.log('mesh 数', stats.meshes, '三角面', stats.triangles)
}

main()
