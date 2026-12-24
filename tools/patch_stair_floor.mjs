// 补齐楼梯起步端外侧地板；首层与地坪齐平，其余层抬高 12cm 与楼面做法层齐平
import fs from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { Part, exportGLB, meshCount } from './glb-kit.mjs'

const BASE_TOP = 0.25
const STOREY = 3.0
const X0 = 1.70
const X1 = 4.46
const Z0 = -13.45
const Z1 = -11.65
const FINISH = 0.12

function loadGLB(file) {
  const buf = fs.readFileSync(file)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  return new Promise((res, rej) => {
    new GLTFLoader().parse(ab, '', res, rej)
  })
}

for (const [file, floors, name] of [
  ['public/models/building_frame.glb', 3, 'BuildingFrame'],
  ['public/models/building_frame_tall.glb', 5, 'BuildingFrameTall'],
  ['public/models/building_frame_plus.glb', 9, 'BuildingFramePlus'],
]) {
  const gltf = await loadGLB(file)
  const scene = gltf.scene
  scene.updateMatrixWorld(true)

  const part = new Part(`${name}_StairFloorFinish`)
  for (let lv = 0; lv < floors; lv += 1) {
    const z0 = BASE_TOP + lv * STOREY
    const top = (lv === 0 ? z0 : z0 + FINISH) - 0.002
    part.box([X1 - X0, 0.12, Z1 - Z0],
      [(X0 + X1) / 2, top - 0.06, (Z0 + Z1) / 2], null, 'concrete')
  }

  // 屋面层：楼面板比结构面高 15cm，同样把梯井口补齐
  const roofTop = BASE_TOP + floors * STOREY + 0.15 - 0.002
  part.box([X1 - X0, 0.12, Z1 - Z0],
    [(X0 + X1) / 2, roofTop - 0.06, (Z0 + Z1) / 2], null, 'concrete')
  scene.add(part.build())

  await exportGLB(scene, file)
  console.log(`${file}: 补楼面，${meshCount(scene).triangles} 三角`)
}



