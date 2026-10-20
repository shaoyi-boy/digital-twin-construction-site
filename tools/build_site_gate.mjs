// 生成工地大门 GLB：门柱、门楣招牌、钢栅栏对开门、人行通道、门卫室、监控与标线。
// 门扇保留 SiteGate_LeafL / SiteGate_LeafR 节点，前端 SiteGate.js 直接驱动开合。

import fs from 'node:fs'
import * as THREE from 'three'
import { Part, exportGLB, meshCount, mirrorZ } from './glb-kit.mjs'

const OPEN_W = 8.0 // 门洞净宽
const PILLAR_W = 1.0 // 门柱截面
const PILLAR_X = OPEN_W / 2 + PILLAR_W / 2 // 门柱中心 ±4.5
const PILLAR_H = 5.0
const LEAF_W = 3.9 // 单扇宽
const LEAF_H = 3.2

// 门洞两侧的门柱、门楣、招牌
function buildStatic() {
  const p = new Part('SiteGate')

  for (const sx of [-PILLAR_X, PILLAR_X]) {
    // 两级混凝土基座
    p.box([PILLAR_W + 0.62, 0.35, PILLAR_W + 0.62], [sx, 0.175, 0], null, 'concrete_dark')
    p.box([PILLAR_W + 0.34, 0.55, PILLAR_W + 0.34], [sx, 0.62, 0], null, 'concrete')
    p.box([PILLAR_W + 0.14, 0.16, PILLAR_W + 0.14], [sx, 0.98, 0], null, 'concrete_dark')

    // 砖砌柱身 + 石材腰线
    const body0 = 1.06
    p.box([PILLAR_W, PILLAR_H - body0 - 0.45, PILLAR_W], [sx, (body0 + PILLAR_H - 0.45) / 2, 0], null, 'brick')
    for (let y = body0 + 0.62; y < PILLAR_H - 0.55; y += 0.62) {
      p.box([PILLAR_W + 0.05, 0.035, PILLAR_W + 0.05], [sx, y, 0], null, 'concrete')
    }

    // 柱顶双层压顶
    p.box([PILLAR_W + 0.26, 0.20, PILLAR_W + 0.26], [sx, PILLAR_H - 0.35, 0], null, 'concrete')
    p.box([PILLAR_W + 0.50, 0.30, PILLAR_W + 0.50], [sx, PILLAR_H - 0.10, 0], null, 'concrete_dark')
    p.box([PILLAR_W + 0.30, 0.14, PILLAR_W + 0.30], [sx, PILLAR_H + 0.12, 0], null, 'concrete')

    // 柱顶庭院灯
    p.cylinder(0.07, 0.34, [sx, PILLAR_H + 0.36, 0], null, 'steel_gray', 8)
    p.box([0.32, 0.18, 0.32], [sx, PILLAR_H + 0.60, 0], null, 'lamp_white')
    p.box([0.38, 0.05, 0.38], [sx, PILLAR_H + 0.71, 0], null, 'concrete_dark')

    // 监控挑臂 + 摄像头
    p.beam([sx, PILLAR_H - 1.35, PILLAR_W / 2 + 0.02], [sx, PILLAR_H - 1.15, PILLAR_W / 2 + 0.66], 0.055, 'galvanized')
    p.box([0.20, 0.20, 0.34], [sx, PILLAR_H - 1.12, PILLAR_W / 2 + 0.80], null, 'wall_white')
    p.box([0.12, 0.12, 0.12], [sx, PILLAR_H - 1.12, PILLAR_W / 2 + 1.00], null, 'rail_black')

    // 柱脚黄黑防撞护角
    for (const dz of [-1, 1]) {
      p.box([0.10, 0.95, 0.10], [sx, 0.48, dz * (PILLAR_W / 2 - 0.02)], null, 'hazard_yellow')
    }
  }

  // 门楣主梁 + 下沿线条
  const lintelW = OPEN_W + PILLAR_W * 2 + 0.4
  p.box([lintelW, 0.50, 0.62], [0, 4.10, 0], null, 'concrete')
  p.box([lintelW + 0.08, 0.12, 0.30], [0, 3.82, -0.16], null, 'concrete_dark')

  // 项目招牌：蓝底 + 铝边框，文字由前端 CanvasTexture 叠加，避免 GLB 内缺字体
  const signW = 9.8
  p.box([signW, 1.20, 0.24], [0, 5.06, 0], null, 'board_blue')
  p.box([signW + 0.24, 0.10, 0.18], [0, 5.72, 0], null, 'steel_gray')
  p.box([signW + 0.24, 0.10, 0.18], [0, 4.40, 0], null, 'steel_gray')
  for (const sx of [-(signW + 0.24) / 2, (signW + 0.24) / 2]) {
    p.box([0.10, 1.42, 0.18], [sx, 5.06, 0], null, 'steel_gray')
  }
  // 招牌底部投光灯
  for (const sx of [-2.6, 0, 2.6]) {
    p.box([0.26, 0.10, 0.20], [sx, 4.32, -0.20], null, 'steel_gray')
    p.box([0.22, 0.04, 0.16], [sx, 4.26, -0.20], null, 'lamp_white')
  }

  return p
}

// 人行通道：门架、顶棚、人脸识别、翼闸、地面标线
function buildPedestrian(p) {
  const cx = OPEN_W / 2 + PILLAR_W + 1.1 // 6.1
  const halfW = 1.1
  const h = 2.85

  for (const sx of [cx - halfW, cx + halfW]) {
    p.box([0.40, 0.26, 0.40], [sx, 0.13, 0], null, 'concrete')
    p.box([0.24, h, 0.24], [sx, h / 2, 0], null, 'steel_gray')
    p.box([0.34, 0.10, 0.34], [sx, h + 0.05, 0], null, 'steel_blue')
  }
  p.box([2.6, 0.14, 0.32], [cx, h, 0], null, 'steel_blue')

  // 顶棚：主棚 + 前檐
  p.box([2.9, 0.07, 1.5], [cx, h + 0.16, -0.25], null, 'roof_blue')
  p.box([2.9, 0.05, 0.55], [cx, h + 0.10, -1.05], [0.28, 0, 0], 'roof_blue')
  p.box([2.9, 0.05, 0.18], [cx, h + 0.20, 0.50], null, 'steel_gray')

  // 人脸识别终端（立柱 + 屏幕 + 摄像头）
  p.box([0.30, 0.12, 0.30], [cx - halfW + 0.36, 0.06, -0.05], null, 'steel_gray')
  p.box([0.10, 1.45, 0.10], [cx - halfW + 0.36, 0.78, -0.05], null, 'steel_gray')
  p.box([0.22, 0.34, 0.10], [cx - halfW + 0.36, 1.52, -0.10], null, 'board_blue')
  p.box([0.14, 0.08, 0.08], [cx - halfW + 0.36, 1.75, -0.12], null, 'rail_black')

  // 翼闸：两台机箱（翼板拆成独立节点，供开合动画使用）
  for (const sx of [cx - 0.62, cx + 0.62]) {
    p.box([0.26, 0.92, 0.58], [sx, 0.46, 0], null, 'steel_gray')
    p.box([0.30, 0.06, 0.62], [sx, 0.94, 0], null, 'board_blue')
  }

  // 地面导向标线
  for (let k = 0; k < 3; k += 1) {
    p.box([1.7, 0.02, 0.14], [cx, 0.012, 0.5 + k * 0.42], null, 'hazard_yellow')
  }
}

// 人行通道翼闸挡板：铰链在机箱内缘，向通道中间伸出，可绕竖直轴开合
function buildWing(name, hingeX, dir) {
  const p = new Part(name)
  const w = 0.42
  p.box([w, 0.34, 0.03], [dir * w / 2, 0.86, 0], null, 'glass')
  p.box([w, 0.04, 0.05], [dir * w / 2, 1.02, 0], null, 'steel_gray')
  p.box([w, 0.04, 0.05], [dir * w / 2, 0.70, 0], null, 'steel_gray')
  const group = p.build()
  group.position.set(hingeX, 0, 0)
  return group
}

// 门卫室：3×3 板房，门窗朝西
function buildGateHouse(p) {
  const hx = 9.6
  const hz = 3.6
  const sz = 3.0
  const wallH = 2.8

  p.box([sz + 0.6, 0.26, sz + 0.6], [hx, 0.13, hz], null, 'concrete')
  p.box([sz + 0.3, 0.12, sz + 0.3], [hx, 0.32, hz], null, 'concrete_dark')
  p.box([sz, wallH, sz], [hx, 0.39 + wallH / 2, hz], null, 'wall_white')
  p.box([sz + 0.06, 0.30, sz + 0.06], [hx, 0.54, hz], null, 'concrete_dark')

  // 屋顶 + 挑檐
  p.box([sz + 0.55, 0.14, sz + 0.55], [hx, 0.39 + wallH + 0.08, hz], null, 'roof_blue')
  p.box([sz + 0.30, 0.10, sz + 0.30], [hx, 0.39 + wallH + 0.20, hz], null, 'concrete')

  // 西向值班窗（-X 面）
  p.box([0.06, 1.00, 1.40], [hx - sz / 2 - 0.03, 2.05, hz - 0.55], null, 'glass')
  p.box([0.08, 0.07, 1.48], [hx - sz / 2 - 0.04, 1.53, hz - 0.55], null, 'concrete')
  p.box([0.08, 0.07, 1.48], [hx - sz / 2 - 0.04, 2.57, hz - 0.55], null, 'concrete')
  // 南向侧窗（-Z 面）
  p.box([1.10, 0.95, 0.06], [hx + 0.35, 2.05, hz - sz / 2 - 0.03], null, 'glass')
  for (const dx of [-0.62, 0.62]) {
    p.box([0.07, 1.05, 0.08], [hx + 0.35 + dx, 2.05, hz - sz / 2 - 0.04], null, 'concrete')
  }

  // 门（西面靠北）
  p.box([0.06, 2.00, 0.90], [hx - sz / 2 - 0.03, 1.39, hz + 0.75], null, 'door_gray')
  p.box([0.10, 0.08, 0.98], [hx - sz / 2 - 0.05, 2.41, hz + 0.75], null, 'concrete')

  // 雨棚
  p.box([1.05, 0.06, 1.70], [hx - sz / 2 - 0.50, 2.52, hz + 0.55], [0, 0, -0.12], 'roof_blue')
  for (const dz of [-0.55, 1.55]) {
    p.beam([hx - sz / 2 - 0.98, 2.46, hz + 0.55 + (dz - 0.55) * 0.0], [hx - sz / 2 - 0.04, 2.52, hz + dz], 0.05, 'steel_gray')
  }

  // 空调外机
  p.box([0.72, 0.52, 0.30], [hx + 0.75, 0.75, hz - sz / 2 - 0.18], null, 'wall_white')
  p.box([0.62, 0.42, 0.03], [hx + 0.75, 0.75, hz - sz / 2 - 0.34], null, 'steel_gray')
}

// 地面减速带与车道标线
function buildGroundMarks(p) {
  for (const z of [2.2, 3.6]) {
    p.box([OPEN_W - 0.4, 0.06, 0.36], [0, 0.03, z], null, 'hazard_yellow')
  }
  p.box([0.18, 0.015, 7.0], [-OPEN_W / 2 + 0.5, 0.008, 0], null, 'line_white')
  p.box([0.18, 0.015, 7.0], [OPEN_W / 2 - 0.5, 0.008, 0], null, 'line_white')
  for (let x = -OPEN_W / 2 + 0.9; x <= OPEN_W / 2 - 0.9; x += 1.0) {
    p.box([0.55, 0.015, 0.16], [x, 0.008, 6.2], null, 'line_white')
  }
}

// 单扇钢栅栏门：dir=1 向右伸，dir=-1 向左伸
function buildLeaf(name, hingeX, dir) {
  const p = new Part(name)
  const x0 = 0
  const x1 = dir * LEAF_W
  const lo = Math.min(x0, x1)
  const hi = Math.max(x0, x1)

  // 外框
  for (const y of [0.12, LEAF_H - 0.10]) {
    p.box([LEAF_W, 0.10, 0.10], [(lo + hi) / 2, y, 0], null, 'steel_blue')
  }
  for (const x of [lo + 0.05, hi - 0.05]) {
    p.box([0.10, LEAF_H - 0.12, 0.10], [x, LEAF_H / 2, 0], null, 'steel_blue')
  }

  // 竖杆
  const barGap = 0.19
  const n = Math.floor((LEAF_W - 0.2) / barGap)
  for (let i = 1; i < n; i += 1) {
    const x = lo + 0.1 + i * barGap
    p.box([0.045, LEAF_H - 0.30, 0.045], [x, LEAF_H / 2, 0], null, 'galvanized')
  }

  // 横撑 + 斜撑
  for (const y of [0.95, 2.05]) {
    p.box([LEAF_W - 0.12, 0.06, 0.06], [(lo + hi) / 2, y, 0], null, 'steel_blue')
  }
  p.beam([lo + 0.12, 0.30, 0.01], [hi - 0.12, 2.90, 0.01], 0.05, 'steel_blue')

  // 白色反光条
  p.box([LEAF_W - 0.3, 0.10, 0.02], [(lo + hi) / 2, 0.60, -0.06], null, 'line_white')

  // 底部导向轮
  for (const x of [lo + 0.6, hi - 0.6]) {
    p.cylinder(0.09, 0.09, [x, 0.09, 0], [Math.PI / 2, 0, 0], 'machine_dark', 10)
  }

  // 铰链
  for (const y of [0.55, 2.55]) {
    p.box([0.14, 0.20, 0.16], [lo + (dir > 0 ? 0.02 : -0.02), y, 0], null, 'steel_gray')
  }

  const group = p.build()
  group.position.set(hingeX, 0, 0)
  return group
}

async function main() {
  const staticPart = buildStatic()
  buildPedestrian(staticPart)
  buildGateHouse(staticPart)
  buildGroundMarks(staticPart)

  const root = new THREE.Group()
  root.name = 'SiteGateRoot'
  root.add(staticPart.build())
  root.add(buildLeaf('SiteGate_LeafL', -OPEN_W / 2, 1))
  root.add(buildLeaf('SiteGate_LeafR', OPEN_W / 2, -1))

  // 人行通道翼闸挡板，节点名供前端 GateWing 控制器识别
  const pedCx = OPEN_W / 2 + PILLAR_W + 1.1
  root.add(buildWing('SiteGate_WingL', pedCx - 0.49, 1))
  root.add(buildWing('SiteGate_WingR', pedCx + 0.49, -1))

  // 场景里大门沿 +Z 朝外，建模坐标与 Blender 相反，导出前统一镜像
  // 门卫室、人行通道落在 -Z（场地内），监控与减速带落在 +Z（场地外）
  mirrorZ(root)

  const out = 'public/models/site_gate.glb'
  const bytes = await exportGLB(root, out)

  const box = new THREE.Box3().setFromObject(root)
  const stats = meshCount(root)
  console.log('写入', out, `${(bytes / 1024).toFixed(1)} KB`)
  console.log('包围盒 min', box.min.toArray().map((v) => +v.toFixed(2)),
    'max', box.max.toArray().map((v) => +v.toFixed(2)))
  console.log('mesh 数', stats.meshes, '三角面', stats.triangles)

  // 备份一份到临时目录，便于回退
  if (fs.existsSync('.tmp-check') && fs.existsSync('public/models/site_gate.glb')) {
    fs.copyFileSync(out, '.tmp-check/site_gate_new.glb')
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
