// Node 端 GLB 建模工具：用 three.js 基础体拼装并导出 GLB。
// 本机没有 Blender，建筑与大门改由这里生成，坐标统一为 three 的 Y-up。

import fs from 'node:fs'
import * as THREE from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// GLTFExporter 在 Node 里缺 FileReader，补一个最小实现
if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class FileReader {
    constructor() {
      this.result = null
      this.onload = null
      this.onloadend = null
      this.onerror = null
    }

    readAsArrayBuffer(blob) {
      blob.arrayBuffer()
        .then((buf) => {
          this.result = buf
          this.onload?.({ target: this })
          this.onloadend?.({ target: this })
        })
        .catch((err) => {
          this.onerror?.(err)
          this.onloadend?.({ target: this })
        })
    }
  }
}

// 与 blender/scripts/materials.py 的 sRGB 调色板保持一致
export const PALETTE = {
  concrete: 0xc7c7bf,
  concrete_dark: 0x94948f,
  concrete_new: 0xe0dccf,
  brick: 0xb35c47,
  steel_yellow: 0xedae1f,
  steel_gray: 0x8f949c,
  steel_blue: 0x336bb3,
  rebar: 0x73665a,
  paint_red: 0xc73d2e,
  wall_white: 0xe6e6de,
  roof_blue: 0x3d669e,
  glass: 0x99c2d6,
  door_gray: 0x6b737a,
  fence_green: 0x297a5c,
  fence_blue: 0x38619e,
  sand: 0xd1bd8f,
  gravel: 0x8c8780,
  wood: 0xb88c57,
  pipe_steel: 0x80858c,
  asphalt: 0x47474d,
  dirt: 0x8c7560,
  safety_green: 0x33b36b,
  galvanized: 0xbdc2c7,
  hazard_yellow: 0xebc21f,
  cable_black: 0x212126,
  tarp_green: 0x4d7657,
  tarp_blue: 0x3d5789,
  net_green: 0x247047,
  line_white: 0xebebde,
  board_blue: 0x24579e,
  lamp_white: 0xfaf5db,
  lamp_red: 0xdb291f,
  machine_yellow: 0xedae1a,
  machine_dark: 0x42454a,
  machine_orange: 0xe0731f,
  stone: 0xcccfd4,
  rail_black: 0x1a1c21,
}

const ALPHA = { safety_green: 0.4, net_green: 0.55, glass: 0.35 }
const EMISSIVE = {
  lamp_white: [0xf2ebcc, 1.2],
  lamp_red: [0xe6291e, 1.6],
}

let materialCache = null

export function getMaterials() {
  if (materialCache) return materialCache
  materialCache = {}
  for (const [name, hex] of Object.entries(PALETTE)) {
    const mat = new THREE.MeshStandardMaterial({
      color: hex,
      roughness: 0.85,
      metalness: 0,
      name,
    })
    if (ALPHA[name] !== undefined) {
      mat.transparent = true
      mat.opacity = ALPHA[name]
      mat.depthWrite = false
      mat.side = THREE.DoubleSide
    }
    if (EMISSIVE[name]) {
      mat.emissive = new THREE.Color(EMISSIVE[name][0])
      mat.emissiveIntensity = EMISSIVE[name][1]
    }
    materialCache[name] = mat
  }
  return materialCache
}

// 部件：按材质收集几何，最后合并成少量 mesh，减少 draw call
export class Part {
  constructor(name) {
    this.name = name
    this.buckets = new Map()
  }

  _add(mat, geo) {
    if (!this.buckets.has(mat)) this.buckets.set(mat, [])
    this.buckets.get(mat).push(geo)
  }

  // size=[x,y,z]，pos=[x,y,z]，rot=[rx,ry,rz]
  box(size, pos = [0, 0, 0], rot = null, mat = 'concrete') {
    const geo = new THREE.BoxGeometry(size[0], size[1], size[2])
    if (rot) geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])))
    geo.translate(pos[0], pos[1], pos[2])
    this._add(mat, geo)
    return this
  }

  // 两点之间连方杆
  beam(start, end, width, mat = 'steel_gray', depth = null) {
    const a = new THREE.Vector3(...start)
    const b = new THREE.Vector3(...end)
    const dir = b.clone().sub(a)
    const len = dir.length()
    if (len < 1e-6) return this
    const geo = new THREE.BoxGeometry(width, depth ?? width, len)
    const quat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      dir.clone().normalize()
    )
    geo.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(quat))
    const mid = a.clone().add(b).multiplyScalar(0.5)
    geo.translate(mid.x, mid.y, mid.z)
    this._add(mat, geo)
    return this
  }

  // 圆柱，默认沿 Y 轴
  cylinder(radius, height, pos = [0, 0, 0], rot = null, mat = 'steel_gray', segments = 12) {
    const geo = new THREE.CylinderGeometry(radius, radius, height, segments)
    if (rot) geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])))
    geo.translate(pos[0], pos[1], pos[2])
    this._add(mat, geo)
    return this
  }

  build() {
    const materials = getMaterials()
    const group = new THREE.Group()
    group.name = this.name
    for (const [matName, geos] of this.buckets) {
      const merged = mergeGeometries(geos, false)
      geos.forEach((g) => g.dispose())
      if (!merged) continue
      const mesh = new THREE.Mesh(merged, materials[matName])
      mesh.name = `${this.name}_${matName}`
      mesh.castShadow = true
      mesh.receiveShadow = true
      group.add(mesh)
    }
    return group
  }
}

export function meshCount(root) {
  let n = 0
  let tris = 0
  root.traverse((o) => {
    if (!o.isMesh) return
    n += 1
    tris += o.geometry.attributes.position.count / 3
  })
  return { meshes: n, triangles: Math.round(tris) }
}

export async function exportGLB(root, filePath) {
  const exporter = new GLTFExporter()
  const glb = await new Promise((resolve, reject) => {
    exporter.parse(root, resolve, reject, { binary: true })
  })
  fs.writeFileSync(filePath, Buffer.from(glb))
  return glb.byteLength
}

// 沿 Z 轴镜像（Blender 与 three 的 Z 朝向相反时用），同时翻转三角形绕序
export function mirrorZ(root) {
  const m = new THREE.Matrix4().makeScale(1, 1, -1)
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return
    o.geometry.applyMatrix4(m)
    const index = o.geometry.index
    if (index) {
      const arr = index.array
      for (let i = 0; i < arr.length; i += 3) {
        const t = arr[i + 1]
        arr[i + 1] = arr[i + 2]
        arr[i + 2] = t
      }
      index.needsUpdate = true
    }
    o.geometry.computeBoundingBox()
    o.geometry.computeBoundingSphere()
  })
  return root
}

// 命名节点：给导出结果保留可被前端关节动画识别的名字
export function namedPart(name) {
  return new Part(name)
}
