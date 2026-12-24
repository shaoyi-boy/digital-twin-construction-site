// 平台重做：删掉原来那块会闪的混凝土平台，换成白色平台板，
// 并在平台外沿补一段黑色栏杆，把上下两跑的栏杆连成一圈。

import fs from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { Part, exportGLB, meshCount } from './glb-kit.mjs'

const RUN1_X0 = 2.15
const RUN1_X1 = 3.00
const RUN2_X0 = 3.08
const RUN2_X1 = 3.93
const MID_Z = -15.34
const LANDING_Z1 = -16.64
const BASE_TOP = 0.25
const STOREY = 3.0
const RAIL_H = 0.95

function loadGLB(file) {
  const buf = fs.readFileSync(file)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  return new Promise((res, rej) => {
    new GLTFLoader().parse(ab, '', res, rej)
  })
}

function buildLanding(p, z0) {
  const y = z0 + 1.5
  const x0 = RUN1_X0
  const x1 = RUN2_X1
  const w = x1 - x0
  const cx = (x0 + x1) / 2

  // 白色平台板，顶面与两跑踏步齐平
  p.box([w, 0.12, MID_Z - LANDING_Z1], [cx, y - 0.06, (MID_Z + LANDING_Z1) / 2], null, 'stone')

  // 外沿黑色栏杆：立柱 + 上下横杆
  const zEdge = LANDING_Z1 + 0.04
  const posts = 7
  for (let i = 0; i < posts; i += 1) {
    const px = x0 + 0.05 + (w - 0.1) * (i / (posts - 1))
    p.box([0.06, RAIL_H, 0.06], [px, y + RAIL_H / 2, zEdge], null, 'rail_black')
  }
  p.box([w, 0.06, 0.09], [cx, y + RAIL_H, zEdge], null, 'rail_black')
  p.box([w, 0.04, 0.05], [cx, y + RAIL_H * 0.55, zEdge], null, 'rail_black')

  // 两侧各一小段回折，接到原有梯段栏杆上
  for (const px of [x0 + 0.03, x1 - 0.03]) {
    p.box([0.06, 0.06, MID_Z - LANDING_Z1], [px, y + RAIL_H, (MID_Z + LANDING_Z1) / 2], null, 'rail_black')
    p.box([0.06, RAIL_H, 0.06], [px, y + RAIL_H / 2, MID_Z - 0.03], null, 'rail_black')
  }
}

for (const [file, floors, name] of [
  ['public/models/building_frame.glb', 3, 'BuildingFrame'],
  ['public/models/building_frame_tall.glb', 5, 'BuildingFrameTall'],
  ['public/models/building_frame_plus.glb', 9, 'BuildingFramePlus'],
]) {
  const gltf = await loadGLB(file)
  const scene = gltf.scene
  scene.updateMatrixWorld(true)

  const drop = []
  scene.traverse((o) => {
    if (/NewStairs_concrete$/.test(o.name)) drop.push(o)
  })
  for (const o of drop) o.parent?.remove(o)

  const part = new Part(`${name}_StairLanding`)
  for (let lv = 0; lv < floors; lv += 1) {
    buildLanding(part, BASE_TOP + lv * STOREY)
  }
  scene.add(part.build())

  await exportGLB(scene, file)
  console.log(`${file}: 删旧平台 ${drop.length} 个，写入 ${meshCount(scene).triangles} 三角`)
}
