// 给每级踏步补实体支撑，让台阶连成整体（只补踏步，不动平台）
import fs from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { Part, exportGLB, meshCount } from './glb-kit.mjs'

const RUN1_X0 = 2.15
const RUN1_X1 = 3.00
const RUN2_X0 = 3.08
const RUN2_X1 = 3.93
const ENTRY_Z = -13.0
const MID_Z = -15.34
const STEPS = 9
const RISE = 1.5 / STEPS
const GOING = (ENTRY_Z - MID_Z) / STEPS
const BASE_TOP = 0.25
const STOREY = 3.0

function loadGLB(file) {
  const buf = fs.readFileSync(file)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  return new Promise((res, rej) => {
    new GLTFLoader().parse(ab, '', res, rej)
  })
}

function fillSteps(p, z0) {
  const midY = z0 + 1.5
  const w = RUN1_X1 - RUN1_X0
  const gap = 0.06

  for (let i = 0; i < STEPS; i += 1) {
    const z1 = ENTRY_Z - (i + 0.5) * GOING
    const top1 = z0 + (i + 1) * RISE - gap
    const bot1 = Math.max(z0, top1 - 0.36)
    p.box([w, top1 - bot1, GOING], [(RUN1_X0 + RUN1_X1) / 2, (bot1 + top1) / 2, z1], null, 'concrete_new')

    const z2 = MID_Z + (i + 0.5) * GOING
    const top2 = midY + (i + 1) * RISE - gap
    const bot2 = Math.max(z0, top2 - 0.36)
    p.box([w, top2 - bot2, GOING], [(RUN2_X0 + RUN2_X1) / 2, (bot2 + top2) / 2, z2], null, 'concrete_new')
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

  const part = new Part(`${name}_StepFill`)
  for (let lv = 0; lv < floors; lv += 1) {
    fillSteps(part, BASE_TOP + lv * STOREY)
  }
  scene.add(part.build())

  await exportGLB(scene, file)
  console.log(`${file}: 踏步补实，${meshCount(scene).triangles} 三角`)
}
