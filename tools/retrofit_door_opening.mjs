// 给 4 号楼底层开一个真正的入口洞：把幕墙玻璃、竖挺、旧静态门按矩形范围裁掉。
// 幕墙玻璃是通高整块，只按顶点判定删不掉，这里用三角形与 AABB 的差集精确裁剪。

import fs from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { exportGLB, meshCount } from './glb-kit.mjs'

const FILE = 'public/models/building_frame_plus.glb'

// 门洞 AABB（楼栋局部坐标）：X 7.1~10.9、Y 0.30~3.00、Z -0.5~0.9
// 雨棚在 Z≈1.75，不在裁剪范围；玻璃/竖挺在 Z 0.1~0.25，会被挖开
const BOX = { x0: 7.1, x1: 10.9, y0: 0.30, y1: 3.0, z0: -0.5, z1: 0.9 }
const TARGET = new Set(['glass', 'galvanized', 'door_gray', 'wall_white', 'board_blue'])

function loadGLB(file) {
  const buf = fs.readFileSync(file)
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  return new Promise((resolve, reject) => {
    new GLTFLoader().parse(ab, '', resolve, reject)
  })
}

// 多边形按平面裁剪，保留 n·p + c >= 0 的一侧
function clipPolygon(poly, nx, ny, nz, c) {
  const out = []
  const dist = (p) => nx * p.x + ny * p.y + nz * p.z + c
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const da = dist(a)
    const db = dist(b)
    if (da >= -1e-7) out.push(a)
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db)
      out.push(new THREE.Vector3().lerpVectors(a, b, t))
    }
  }
  return out
}

// 三角形减去 AABB，返回盒外的多边形列表
function subtractBox(tri, box) {
  const result = []
  const survivors = []

  // 先按 X 切：盒左、盒右保留，中间继续
  const left = clipPolygon(tri, -1, 0, 0, box.x0)
  const right = clipPolygon(tri, 1, 0, 0, -box.x1)
  const mid = clipPolygon(clipPolygon(tri, 1, 0, 0, -box.x0), -1, 0, 0, box.x1)
  if (left.length >= 3) result.push(left)
  if (right.length >= 3) result.push(right)
  if (mid.length >= 3) survivors.push(mid)

  // 再按 Y 切：盒下、盒上保留，中间落在洞里删除
  for (const p of survivors) {
    const below = clipPolygon(p, 0, -1, 0, box.y0)
    const above = clipPolygon(p, 0, 1, 0, -box.y1)
    if (below.length >= 3) result.push(below)
    if (above.length >= 3) result.push(above)
  }
  return result
}

function cutMesh(mesh, box) {
  const geo = mesh.geometry
  const pos = geo.attributes.position
  const index = geo.index
  if (!index) return 0

  const tri = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  const out = []
  let removedTris = 0
  let changed = 0

  for (let i = 0; i < index.count; i += 3) {
    for (let k = 0; k < 3; k += 1) tri[k].fromBufferAttribute(pos, index.getX(i + k))
    const polys = subtractBox(tri, box)
    if (!polys.length) {
      removedTris += 1
      changed += 1
      continue
    }
    // 判断是否被部分裁剪：顶点数量超过 1 个三角形（3 顶点）
    let vcount = 0
    for (const p of polys) vcount += p.length
    if (vcount > 3) changed += 1
    for (const poly of polys) {
      for (let k = 1; k < poly.length - 1; k += 1) {
        out.push(poly[0].x, poly[0].y, poly[0].z)
        out.push(poly[k].x, poly[k].y, poly[k].z)
        out.push(poly[k + 1].x, poly[k + 1].y, poly[k + 1].z)
      }
    }
  }

  if (!changed) return 0

  const next = new THREE.BufferGeometry()
  next.setAttribute('position', new THREE.Float32BufferAttribute(out, 3))
  next.computeVertexNormals()
  next.computeBoundingBox()
  next.computeBoundingSphere()
  mesh.geometry.dispose()
  mesh.geometry = next
  return changed
}

const gltf = await loadGLB(FILE)
const changed = {}

gltf.scene.traverse((o) => {
  if (!o.isMesh) return
  const mats = Array.isArray(o.material) ? o.material : [o.material]
  if (!mats.some((m) => TARGET.has(m?.name))) return
  const n = cutMesh(o, BOX)
  if (n) changed[mats.map((m) => m?.name).join(',')] = n
})

const bytes = await exportGLB(gltf.scene, FILE)
const stats = meshCount(gltf.scene)
console.log('裁剪三角形:', changed)
console.log(`写入 ${FILE}: ${(bytes / 1024).toFixed(1)} KB, 三角面 ${stats.triangles}`)
