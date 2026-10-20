// 把现有楼栋 GLB 里的单跑直梯替换成双跑楼梯。
// 原楼梯：stone/rail_black 两个独立 mesh + 楼梯间内的一段混凝土斜板。
// 做法：删掉这三部分，按同一楼梯间尺寸重建两跑 + 休息平台 + 楼层平台补板。

import fs from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { Part, exportGLB, meshCount } from './glb-kit.mjs'

// 现有楼栋局部坐标：主体 X 0~18、Z -18~0，楼梯间在 (X 0~6, Z -18~-12)
const BAY_X0 = 2.10 // 原楼板洞口西边
const BAY_X1 = 4.06 // 原楼板洞口东边
const RUN_W = 0.85
const GAP = 0.08
const RUN1_X0 = 2.15
const RUN1_X1 = RUN1_X0 + RUN_W
const RUN2_X0 = RUN1_X1 + GAP
const RUN2_X1 = RUN2_X0 + RUN_W
const ENTRY_Z = -13.0 // 楼层平台边（第二跑顶端）
const MID_Z = -15.34 // 中间平台边
const LANDING_Z1 = -16.64
const STEPS = 9
const RISE = 1.5 / STEPS
const GOING = (ENTRY_Z - MID_Z) / STEPS // 0.26
const BASE_TOP = 0.25
const STOREY = 3.0

function loadGLB(file) {
  const buf = fs.readFileSync(file)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  return new Promise((resolve, reject) => {
    new GLTFLoader().parse(ab, '', resolve, reject)
  })
}

// 删除楼梯区域内的混凝土斜板。
// 原单跑斜板两端会伸出旧洞口，按"三顶点都在区域"判断会漏删；
// 改成看三角形重心 + 法线倾角：水平楼板和垂直梁柱保留，只删斜面。
function stripStairConcrete(mesh) {
  const pos = mesh.geometry.attributes.position
  const index = mesh.geometry.index
  if (!index) return 0

  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const center = new THREE.Vector3()
  const normal = new THREE.Vector3()

  const keep = []
  let removed = 0
  for (let i = 0; i < index.count; i += 3) {
    const ia = index.getX(i)
    const ib = index.getX(i + 1)
    const ic = index.getX(i + 2)
    a.fromBufferAttribute(pos, ia)
    b.fromBufferAttribute(pos, ib)
    c.fromBufferAttribute(pos, ic)
    center.copy(a).add(b).add(c).multiplyScalar(1 / 3)
    normal.copy(b).sub(a).cross(c.clone().sub(a)).normalize()

    const inside = center.x > 2.10 && center.x < 4.10 && center.z < -11.70 && center.z > -17.60
    const sloped = Math.abs(normal.y) > 0.15 && Math.abs(normal.y) < 0.90

    if (inside && sloped) {
      removed += 1
      continue
    }
    keep.push(ia, ib, ic)
  }
  if (!removed) return 0
  mesh.geometry.setIndex(keep)
  mesh.geometry.computeBoundingBox()
  mesh.geometry.computeBoundingSphere()
  return removed
}

function buildStair(p, z0) {
  const yTop = z0 + STOREY
  const midY = z0 + 1.5

  // 第一跑：Z -13.0 → -15.34，向 -Z 上升
  for (let i = 0; i < STEPS; i += 1) {
    const z = ENTRY_Z - (i + 0.5) * GOING
    const y = z0 + (i + 1) * RISE
    p.box([RUN_W, 0.05, GOING], [(RUN1_X0 + RUN1_X1) / 2, y - 0.025, z], null, 'stone')
    // 防滑条
    p.box([RUN_W - 0.1, 0.02, 0.04], [(RUN1_X0 + RUN1_X1) / 2, y, z + GOING * 0.32], null, 'hazard_yellow')
  }
  const ang = Math.atan2(1.5, ENTRY_Z - MID_Z)
  const len = Math.hypot(1.5, ENTRY_Z - MID_Z)
  p.box([RUN_W, 0.12, len], [(RUN1_X0 + RUN1_X1) / 2, z0 + 0.75 - 0.06, (ENTRY_Z + MID_Z) / 2],
    [ang, 0, 0], 'concrete')

  // 中间休息平台
  p.box([RUN2_X1 - RUN1_X0, 0.12, LANDING_Z1 - MID_Z],
    [(RUN1_X0 + RUN2_X1) / 2, midY - 0.06, (MID_Z + LANDING_Z1) / 2], null, 'concrete')

  // 第二跑：Z -15.34 → -13.0，向 +Z 上升
  for (let i = 0; i < STEPS; i += 1) {
    const z = MID_Z + (i + 0.5) * GOING
    const y = midY + (i + 1) * RISE
    p.box([RUN_W, 0.05, GOING], [(RUN2_X0 + RUN2_X1) / 2, y - 0.025, z], null, 'stone')
    p.box([RUN_W - 0.1, 0.02, 0.04], [(RUN2_X0 + RUN2_X1) / 2, y, z - GOING * 0.32], null, 'hazard_yellow')
  }
  p.box([RUN_W, 0.12, len], [(RUN2_X0 + RUN2_X1) / 2, midY + 0.75 - 0.06, (ENTRY_Z + MID_Z) / 2],
    [-ang, 0, 0], 'concrete')

  // 梯段栏杆：外侧两道 + 平台栏杆
  p.beam([RUN1_X0 - 0.03, z0 + 0.95, ENTRY_Z], [RUN1_X0 - 0.03, midY + 0.95, MID_Z], 0.05, 'rail_black')
  p.beam([RUN2_X1 + 0.03, midY + 0.95, MID_Z], [RUN2_X1 + 0.03, yTop + 0.95, ENTRY_Z], 0.05, 'rail_black')
  for (let i = 0; i <= STEPS; i += 2) {
    const t = i / STEPS
    p.box([0.035, 0.95, 0.035], [RUN1_X0 - 0.03, z0 + t * 1.5 + 0.475, ENTRY_Z - t * (ENTRY_Z - MID_Z)], null, 'rail_black')
    p.box([0.035, 0.95, 0.035], [RUN2_X1 + 0.03, midY + t * 1.5 + 0.475, MID_Z + t * (ENTRY_Z - MID_Z)], null, 'rail_black')
  }
  // 中间平台外沿栏杆
  p.box([RUN2_X1 - RUN1_X0, 0.05, 0.05], [(RUN1_X0 + RUN2_X1) / 2, midY + 0.92, LANDING_Z1 + 0.03], null, 'rail_black')
  for (const x of [RUN1_X0, (RUN1_X0 + RUN2_X1) / 2, RUN2_X1]) {
    p.box([0.035, 0.9, 0.035], [x, midY + 0.45, LANDING_Z1 + 0.03], null, 'rail_black')
  }

  // 楼层平台补板：补上原洞口靠入口端的一小段，作为第二跑的落地楼面
  if (z0 > BASE_TOP + 0.01) {
    p.box([BAY_X1 - BAY_X0, 0.12, -ENTRY_Z - 12.0 + 0.02],
      [(BAY_X0 + BAY_X1) / 2, z0 - 0.06, (-12.0 + ENTRY_Z) / 2], null, 'concrete')
  }
}

async function retrofit(file, name, floors) {
  const gltf = await loadGLB(file)
  const scene = gltf.scene
  scene.updateMatrixWorld(true)

  let removedMesh = 0
  let removedTris = 0
  const toRemove = []

  scene.traverse((o) => {
    if (!o.isMesh) return
    const mats = Array.isArray(o.material) ? o.material : [o.material]
    const names = mats.map((m) => m?.name)
    if (names.includes('stone') || names.includes('rail_black')) {
      toRemove.push(o)
      return
    }
    if (names.includes('concrete')) {
      removedTris += stripStairConcrete(o)
    }
  })
  for (const o of toRemove) {
    o.removeFromParent()
    o.geometry.dispose()
    removedMesh += 1
  }

  const part = new Part(`${name}_NewStairs`)
  for (let lv = 0; lv < floors - 1; lv += 1) {
    buildStair(part, BASE_TOP + lv * STOREY)
  }
  // 最顶层的楼梯（到屋面）也补上，保持每层都有上下通道
  buildStair(part, BASE_TOP + (floors - 1) * STOREY)

  const stairGroup = part.build()
  scene.add(stairGroup)

  const bytes = await exportGLB(scene, file)
  const stats = meshCount(scene)
  console.log(`${name}: 删除旧楼梯 mesh ${removedMesh} 个、混凝土三角 ${removedTris} 个；新模型 ${(bytes / 1024).toFixed(1)} KB，三角 ${stats.triangles}`)
}

const targets = [
  ['public/models/building_frame.glb', 'BuildingFrame', 3],
  ['public/models/building_frame_tall.glb', 'BuildingFrameTall', 5],
  ['public/models/building_frame_plus.glb', 'BuildingFramePlus', 9],
]

for (const [file, name, floors] of targets) {
  await retrofit(file, name, floors)
}
