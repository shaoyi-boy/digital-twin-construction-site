// 删掉仓库山墙内侧的斜撑：它与墙板共面，露出来就是一条闪烁的深色斜线
import fs from 'node:fs'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { exportGLB, meshCount } from './glb-kit.mjs'

const FILE = 'public/models/warehouse.glb'
const DRY = process.argv.includes('--dry')

const buf = fs.readFileSync(FILE)
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
const gltf = await new Promise((res, rej) => {
  new GLTFLoader().parse(ab, '', res, rej)
})
const root = gltf.scene
root.updateMatrixWorld(true)

const a = new THREE.Vector3()
const b = new THREE.Vector3()
const c = new THREE.Vector3()

// 斜撑特征：长边 5m 以上、走向沿 Z 斜向上、贴着山墙（|x| > 6.5）
function isBrace(p0, p1, p2) {
  const e = [
    p0.distanceTo(p1),
    p1.distanceTo(p2),
    p2.distanceTo(p0),
  ]
  const longest = Math.max(...e)
  if (longest < 5.0) return false
  const pts = [p0, p1, p2]
  let best = null
  for (let i = 0; i < 3; i += 1) {
    const q0 = pts[i]
    const q1 = pts[(i + 1) % 3]
    if (q0.distanceTo(q1) === longest) {
      best = [q0, q1]
      break
    }
  }
  if (!best) return false
  const dz = Math.abs(best[1].z - best[0].z)
  const dy = Math.abs(best[1].y - best[0].y)
  if (dz < longest * 0.8) return false
  // 必须是斜的，墙板的上下沿是水平长条，别误删
  if (dy < 0.5) return false
  // 杆件的长侧面是细长三角形，墙板自身的大三角要排除
  const area = new THREE.Vector3()
    .crossVectors(p1.clone().sub(p0), p2.clone().sub(p0))
    .length() / 2
  if (area > longest * longest * 0.02) return false
  const cx = (p0.x + p1.x + p2.x) / 3
  const cy = (p0.y + p1.y + p2.y) / 3
  return Math.abs(cx) > 6.5 && cy > 0.5 && cy < 4.3
}

let removed = 0

root.traverse((o) => {
  if (!o.isMesh) return
  const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry
  const pos = geo.attributes.position
  const keep = []

  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld)
    b.fromBufferAttribute(pos, i + 1).applyMatrix4(o.matrixWorld)
    c.fromBufferAttribute(pos, i + 2).applyMatrix4(o.matrixWorld)
    if (!isBrace(a, b, c)) keep.push(i)
  }

  const cut = pos.count / 3 - keep.length
  if (!cut) return
  removed += cut
  console.log(`${o.name}: 删除 ${cut} 个三角，保留 ${keep.length}`)
  if (DRY) return

  const out = new THREE.BufferGeometry()
  for (const [name, attr] of Object.entries(geo.attributes)) {
    const size = attr.itemSize
    const arr = new Float32Array(keep.length * 3 * size)
    let k = 0
    for (const i of keep) {
      for (let v = 0; v < 3; v += 1) {
        for (let s = 0; s < size; s += 1) {
          arr[k] = attr.array[(i + v) * size + s]
          k += 1
        }
      }
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size))
  }
  out.computeBoundingBox()
  out.computeBoundingSphere()
  o.geometry = out
})

console.log('共删除三角:', removed)
if (!DRY && removed) {
  fs.copyFileSync(FILE, 'C:\\Users\\Lenovo\\AppData\\Local\\Temp\\warehouse_before_brace.glb')
  await exportGLB(root, FILE)
  console.log('导出完成:', FILE, meshCount(root))
}
