// 生成三种在建楼栋 GLB：普通三层、加高施工版、幕墙版。
// 重点：双跑楼梯 + 休息平台、带窗洞的砌体墙、楼层施工细节（材料堆、临电、模板钢筋、防护）。
// 产物输出到 public/models/building_preview/，先供检查，不自动接入场景。

import fs from 'node:fs'
import { Part, exportGLB, meshCount } from './glb-kit.mjs'

const G = 6.0 // 柱网间距
const N = 3 // 三跨 → 18m
const SIZE = G * N
const STOREY = 3.0
const COL = 0.45
const BEAM_W = 0.3
const BEAM_H = 0.6
const SLAB = 0.12
const WALL_T = 0.2
const BASE_TOP = 0.25

// 楼梯间柱网
const STAIR_I = 0
const STAIR_J = 2
const STAIR_X0 = STAIR_I * G
const STAIR_Z0 = STAIR_J * G

// 楼梯几何：双跑，梯段宽 1.2，梯井 0.15，踏步 260 宽、167 高
const RUN_W = 1.2
const RUN1_X0 = 0.55
const RUN1_X1 = RUN1_X0 + RUN_W
const GAP = 0.15
const RUN2_X0 = RUN1_X1 + GAP
const RUN2_X1 = RUN2_X0 + RUN_W
const FLIGHT_Z0 = 13.9
const FLIGHT_Z1 = 16.2
const LANDING_Z0 = 16.2
const LANDING_Z1 = 17.5
const STEPS = 9

// 基础底板（顶面 0.25，和场地地面差一步台阶）
function addBase(p) {
  p.box([SIZE + 4.0, 0.5, SIZE + 4.0], [SIZE / 2, 0, SIZE / 2], null, 'concrete_dark')
  // 柱下独立基础
  for (let i = 0; i <= N; i += 1) {
    for (let j = 0; j <= N; j += 1) {
      p.box([COL + 0.4, 0.16, COL + 0.4], [i * G, BASE_TOP - 0.08, j * G], null, 'concrete')
    }
  }
}

// 柱、梁、楼板（楼梯间留洞）
function addStructure(p, z0, isConstruction, topLevel) {
  const mat = isConstruction ? 'concrete_new' : 'concrete'
  const top = z0 + STOREY

  for (let i = 0; i <= N; i += 1) {
    for (let j = 0; j <= N; j += 1) {
      p.box([COL, STOREY, COL], [i * G, z0 + STOREY / 2, j * G], null, mat)
    }
  }

  // 主梁
  for (let j = 0; j <= N; j += 1) {
    p.box([SIZE + COL, BEAM_H, BEAM_W], [SIZE / 2, top - BEAM_H / 2, j * G], null, mat)
  }
  for (let i = 0; i <= N; i += 1) {
    p.box([BEAM_W, BEAM_H, SIZE + COL], [i * G, top - BEAM_H / 2, SIZE / 2], null, mat)
  }

  // 次梁：每格中间一道，沿 X
  for (let i = 0; i < N; i += 1) {
    for (let j = 0; j < N; j += 1) {
      p.box([G - BEAM_W, 0.5, 0.25], [i * G + G / 2, top - SLAB - 0.25, j * G + G / 2], null, mat)
    }
  }

  // 楼板：普通格整块铺，楼梯间留洞
  for (let i = 0; i < N; i += 1) {
    for (let j = 0; j < N; j += 1) {
      if (i === STAIR_I && j === STAIR_J) {
        addStairSlab(p, z0, top, mat, topLevel)
        continue
      }
      p.box([G, SLAB, G], [i * G + G / 2, top - SLAB / 2, j * G + G / 2], null, mat)
    }
  }
}

// 楼梯间楼板：四块板围出梯段洞口；顶层封板
function addStairSlab(p, z0, top, mat, topLevel) {
  const y = top - SLAB / 2
  const x0 = STAIR_X0 + 0.30
  const x1 = STAIR_X0 + 3.40
  const z0h = STAIR_Z0 + 1.60
  const z1h = STAIR_Z0 + 5.75
  const bx = STAIR_X0
  const bz = STAIR_Z0

  if (topLevel) {
    p.box([G, SLAB, G], [bx + G / 2, y, bz + G / 2], null, mat)
    return
  }

  p.box([x0 - bx, SLAB, G], [(bx + x0) / 2, y, bz + G / 2], null, mat)
  p.box([bx + G - x1, SLAB, G], [(x1 + bx + G) / 2, y, bz + G / 2], null, mat)
  p.box([x1 - x0, SLAB, z0h - bz], [(x0 + x1) / 2, y, (bz + z0h) / 2], null, mat)
  p.box([x1 - x0, SLAB, bz + G - z1h], [(x0 + x1) / 2, y, (z1h + bz + G) / 2], null, mat)
}

// 双跑楼梯：一跑沿 +Z 上到休息平台，二跑折返沿 -Z 上到上层楼面
function addStairs(p, z0) {
  const rise = 1.5 / STEPS
  const going = (FLIGHT_Z1 - FLIGHT_Z0) / STEPS

  // 第一跑薄踏步
  for (let i = 0; i < STEPS; i += 1) {
    const z = FLIGHT_Z0 + (i + 0.5) * going
    const yTop = z0 + (i + 1) * rise
    p.box([RUN_W, 0.05, going], [(RUN1_X0 + RUN1_X1) / 2, yTop - 0.025, z], null, 'stone')
  }
  // 第一跑斜板
  const len1 = Math.hypot(FLIGHT_Z1 - FLIGHT_Z0, 1.5)
  const ang1 = Math.atan2(1.5, FLIGHT_Z1 - FLIGHT_Z0)
  p.box([RUN_W, 0.12, len1], [(RUN1_X0 + RUN1_X1) / 2, z0 + 0.75 - 0.06, (FLIGHT_Z0 + FLIGHT_Z1) / 2],
    [-ang1, 0, 0], 'concrete')

  // 休息平台
  p.box([RUN2_X1 - RUN1_X0, 0.12, LANDING_Z1 - LANDING_Z0],
    [(RUN1_X0 + RUN2_X1) / 2, z0 + 1.5 - 0.06, (LANDING_Z0 + LANDING_Z1) / 2],
    null, 'concrete')

  // 第二跑薄踏步（反向）
  for (let i = 0; i < STEPS; i += 1) {
    const z = FLIGHT_Z1 - (i + 0.5) * going
    const yTop = z0 + 1.5 + (i + 1) * rise
    p.box([RUN_W, 0.05, going], [(RUN2_X0 + RUN2_X1) / 2, yTop - 0.025, z], null, 'stone')
  }
  // 第二跑斜板
  p.box([RUN_W, 0.12, len1], [(RUN2_X0 + RUN2_X1) / 2, z0 + 1.5 + 0.75 - 0.06, (FLIGHT_Z0 + FLIGHT_Z1) / 2],
    [ang1, 0, 0], 'concrete')

  // 梯段栏杆：第一跑沿 +Z 上升，第二跑沿 -Z 上升，方向相反
  const railH = 0.95
  const xL = RUN1_X0 - 0.03
  const xR = RUN2_X1 + 0.03
  p.beam([xL, z0 + railH, FLIGHT_Z0], [xL, z0 + 1.5 + railH, FLIGHT_Z1], 0.05, 'rail_black')
  p.beam([xR, z0 + 1.5 + railH, FLIGHT_Z1], [xR, z0 + 3.0 + railH, FLIGHT_Z0], 0.05, 'rail_black')
  for (let i = 0; i <= STEPS; i += 2) {
    const t = i / STEPS
    p.box([0.035, railH, 0.035],
      [xL, z0 + t * 1.5 + railH / 2, FLIGHT_Z0 + t * (FLIGHT_Z1 - FLIGHT_Z0)], null, 'rail_black')
    p.box([0.035, railH, 0.035],
      [xR, z0 + 1.5 + t * 1.5 + railH / 2, FLIGHT_Z1 - t * (FLIGHT_Z1 - FLIGHT_Z0)], null, 'rail_black')
  }
  // 平台栏杆
  p.box([RUN2_X1 - RUN1_X0, 0.05, 0.05], [(RUN1_X0 + RUN2_X1) / 2, z0 + 2.42, LANDING_Z1 - 0.05], null, 'rail_black')
  for (const x of [RUN1_X0, (RUN1_X0 + RUN2_X1) / 2, RUN2_X1]) {
    p.box([0.035, 0.9, 0.035], [x, z0 + 1.95, LANDING_Z1 - 0.05], null, 'rail_black')
  }

  // 梯段起步防滑条
  for (let i = 0; i < STEPS; i += 1) {
    const z = FLIGHT_Z0 + i * going + 0.04
    p.box([RUN_W - 0.1, 0.02, 0.04], [(RUN1_X0 + RUN1_X1) / 2, z0 + (i + 1) * rise, z], null, 'hazard_yellow')
  }
}

// 外墙：每跨一樘窗，窗间墙 + 窗下墙
function addWalls(p, z0, level) {
  const sill = 0.9
  const winW = 1.8
  const winTop = 2.4

  const faces = [
    { axis: 'x', fixed: 0, dir: -1 }, // 南
    { axis: 'x', fixed: SIZE, dir: 1 }, // 北
    { axis: 'z', fixed: 0, dir: -1 }, // 西
    { axis: 'z', fixed: SIZE, dir: 1 }, // 东
  ]

  for (const face of faces) {
    for (let k = 0; k < N; k += 1) {
      const a0 = k * G + COL / 2
      const a1 = (k + 1) * G - COL / 2
      const c = (a0 + a1) / 2
      const w0 = c - winW / 2
      const w1 = c + winW / 2

      // 窗下墙
      wallBox(p, face, z0, a0, w0, 0, sill)
      wallBox(p, face, z0, w1, a1, 0, sill)
      // 窗间墙
      wallBox(p, face, z0, a0, w0, sill, winTop)
      wallBox(p, face, z0, w1, a1, sill, winTop)

      addWindow(p, face, z0, c, winW, sill, winTop - sill)
      // 窗台压顶
      wallTrim(p, face, z0, c, winW + 0.16, sill - 0.04, 0.07, 0.06)
    }
    // 分层水平分缝，远看像砌块
    if (level === 0) {
      for (let y = z0 + 0.6; y < z0 + 2.4; y += 0.6) {
        for (let k = 0; k < N; k += 1) {
          const a0 = k * G + COL / 2
          const a1 = (k + 1) * G - COL / 2
          wallTrim(p, face, z0, (a0 + a1) / 2, a1 - a0, y, 0.025, 0.012)
        }
      }
    }
  }
}

function wallBox(p, face, z0, a0, a1, y0, y1) {
  if (a1 - a0 < 0.02 || y1 - y0 < 0.02) return
  const len = a1 - a0
  const h = y1 - y0
  const cy = z0 + (y0 + y1) / 2
  if (face.axis === 'x') {
    p.box([len, h, WALL_T], [(a0 + a1) / 2, cy, face.fixed], null, 'brick')
  } else {
    p.box([WALL_T, h, len], [face.fixed, cy, (a0 + a1) / 2], null, 'brick')
  }
}

function wallTrim(p, face, z0, center, len, y, h, d) {
  const cy = z0 + y
  const off = face.dir * (WALL_T / 2 + d / 2)
  if (face.axis === 'x') {
    p.box([len, h, d], [center, cy, face.fixed + off], null, 'concrete')
  } else {
    p.box([d, h, len], [face.fixed + off, cy, center], null, 'concrete')
  }
}

// 窗框 + 玻璃 + 中竖梃
function addWindow(p, face, z0, center, w, sill, h) {
  const cy = z0 + sill + h / 2
  const fw = 0.07
  const fd = 0.09
  const off = face.dir * 0.02

  const frame = (len, height, y, a) => {
    if (face.axis === 'x') {
      p.box([len, height, fd], [a, y, face.fixed + off], null, 'galvanized')
    } else {
      p.box([fd, height, len], [face.fixed + off, y, a], null, 'galvanized')
    }
  }

  frame(w, fw, cy + h / 2 - fw / 2, center)
  frame(w, fw, cy - h / 2 + fw / 2, center)
  frame(fw, h, cy, center - w / 2 + fw / 2)
  frame(fw, h, cy, center + w / 2 - fw / 2)
  frame(fw, h, cy, center)

  // 玻璃
  if (face.axis === 'x') {
    p.box([w - fw * 2, h - fw * 2, 0.03], [center, cy, face.fixed + off], null, 'glass')
  } else {
    p.box([0.03, h - fw * 2, w - fw * 2], [face.fixed + off, cy, center], null, 'glass')
  }
}

// 内隔墙：中间留 0.9m 门洞
function addPartition(p, z0, axis, fixed, from, to) {
  const doorW = 0.9
  const doorH = 2.1
  const c = (from + to) / 2
  const segs = [
    [from, c - doorW / 2],
    [c + doorW / 2, to],
  ]
  for (const [a0, a1] of segs) {
    if (a1 - a0 < 0.1) continue
    if (axis === 'x') {
      p.box([a1 - a0, 2.4, 0.1], [(a0 + a1) / 2, z0 + 1.2, fixed], null, 'brick')
    } else {
      p.box([0.1, 2.4, a1 - a0], [fixed, z0 + 1.2, (a0 + a1) / 2], null, 'brick')
    }
  }
  // 门洞过梁
  if (axis === 'x') {
    p.box([doorW + 0.2, 0.15, 0.12], [c, z0 + doorH + 0.075, fixed], null, 'concrete')
  } else {
    p.box([0.12, 0.15, doorW + 0.2], [fixed, z0 + doorH + 0.075, c], null, 'concrete')
  }
  // 门框
  for (const s of [-1, 1]) {
    if (axis === 'x') {
      p.box([0.06, doorH, 0.12], [c + s * (doorW / 2), z0 + doorH / 2, fixed], null, 'door_gray')
    } else {
      p.box([0.12, doorH, 0.06], [fixed, z0 + doorH / 2, c + s * (doorW / 2)], null, 'door_gray')
    }
  }
}

// 楼层内部施工细节：材料堆、配电箱、灭火器、临时照明、洞口防护
function addInterior(p, z0, level, first) {
  const y = z0

  if (first) {
    // 砖垛
    for (const [bx, bz] of [[3.2, 9.0], [9.4, 3.2], [15.0, 14.6]]) {
      for (let k = 0; k < 5; k += 1) {
        p.box([1.8, 0.18, 1.1], [bx, y + 0.09 + k * 0.19, bz], null, 'brick')
      }
    }
    // 钢筋捆
    for (const bz of [10.6, 12.0]) {
      for (let k = 0; k < 6; k += 1) {
        p.cylinder(0.035, 4.2, [12.0, y + 0.06 + k * 0.07, bz], [0, 0, Math.PI / 2], 'rebar', 6)
      }
      p.box([4.4, 0.05, 0.8], [12.0, y + 0.02, bz], null, 'steel_gray')
    }
    // 模板堆
    for (const [bx, bz] of [[6.4, 15.4], [16.0, 8.0]]) {
      for (let k = 0; k < 6; k += 1) {
        p.box([2.4, 0.04, 1.2], [bx, y + 0.03 + k * 0.045, bz], null, 'wood')
      }
    }
    // 砂浆桶
    for (const [bx, bz] of [[5.0, 8.2], [5.8, 8.9], [10.4, 9.4]]) {
      p.cylinder(0.34, 0.62, [bx, y + 0.31, bz], null, 'machine_yellow', 10)
    }
  }

  // 临时配电箱
  if (level % 2 === 0) {
    p.box([0.65, 0.9, 0.28], [2.2, y + 1.45, 6.2], null, 'hazard_yellow')
    p.box([0.55, 0.7, 0.03], [2.2, y + 1.48, 6.36], null, 'machine_dark')
  }

  // 灭火器
  for (const [bx, bz] of [[6.1, 0.9], [12.1, 0.9]]) {
    p.cylinder(0.10, 0.52, [bx, y + 0.26, bz], null, 'paint_red', 8)
  }

  // 临时照明：梁下吊灯 + 沿柱明线
  const lamps = [[3, 3], [9, 9], [15, 15], [3, 15]]
  for (const [lx, lz] of lamps) {
    p.box([0.03, 0.55, 0.03], [lx, y + 2.65, lz], null, 'cable_black')
    p.box([0.24, 0.10, 0.24], [lx, y + 2.32, lz], null, 'lamp_white')
  }
  p.box([0.02, 0.02, 13.0], [0.72, y + 2.75, 9.0], null, 'cable_black')
  p.box([12.0, 0.02, 0.02], [9.0, y + 2.75, 0.72], null, 'cable_black')

  // 楼梯口临边栏杆（细杆，不挡梯段）
  const gx = STAIR_X0
  const gz = STAIR_Z0
  for (const ry of [y + 1.05, y + 0.55]) {
    p.box([0.05, 0.05, 3.2], [gx + 0.35, ry, gz + 1.6], null, 'paint_red')
    p.box([3.6, 0.05, 0.05], [gx + 1.8, ry, gz + 1.62], null, 'paint_red')
  }
  for (const [px, pz] of [[gx + 0.35, gz + 0.1], [gx + 0.35, gz + 1.62], [gx + 2.0, gz + 1.62], [gx + 3.5, gz + 1.62]]) {
    p.box([0.05, 1.1, 0.05], [px, y + 0.55, pz], null, 'paint_red')
  }
  // 预留洞口覆盖板
  p.box([1.1, 0.05, 1.1], [gx + 4.6, y + 0.04, gz + 4.6], null, 'wood')
  p.box([1.1, 0.06, 0.12], [gx + 4.6, y + 0.10, gz + 4.6], null, 'hazard_yellow')
}

// 施工层：模板、支撑、板筋、甩筋、安全网
function addConstruction(p, z0, isTop, hasSupport) {
  const top = z0 + STOREY

  // 柱头模板
  for (let i = 0; i <= N; i += 1) {
    for (let j = 0; j <= N; j += 1) {
      for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        p.box([dx === 0 ? COL + 0.1 : 0.04, 0.9, dz === 0 ? COL + 0.1 : 0.04],
          [i * G + dx * (COL / 2 + 0.02), top - 0.45, j * G + dz * (COL / 2 + 0.02)],
          null, 'wood')
      }
    }
  }

  // 梁侧模
  for (let j = 0; j <= N; j += 1) {
    for (const dz of [-1, 1]) {
      p.box([SIZE, BEAM_H, 0.03], [SIZE / 2, top - BEAM_H / 2, j * G + dz * (BEAM_W / 2 + 0.02)], null, 'wood')
    }
  }

  // 板筋网
  for (let i = 0; i <= N; i += 1) {
    for (let k = 0; k < 8; k += 1) {
      const z = k * (SIZE / 7)
      p.box([SIZE, 0.025, 0.025], [SIZE / 2, top + 0.03, z], null, 'rebar')
    }
    for (let k = 0; k < 8; k += 1) {
      const x = k * (SIZE / 7)
      p.box([0.025, 0.025, SIZE], [x, top + 0.06, SIZE / 2], null, 'rebar')
    }
    break
  }

  // 满堂支撑（只在最上两层）
  if (hasSupport) {
    for (let i = 0; i <= N * 3; i += 1) {
      for (let j = 0; j <= N * 3; j += 1) {
        const x = i * 2.0
        const z = j * 2.0
        if (x > SIZE || z > SIZE) continue
        p.box([0.05, STOREY - 0.1, 0.05], [x, z0 + (STOREY - 0.1) / 2, z], null, 'steel_gray')
      }
    }
    for (const y of [z0 + 0.9, z0 + 1.8]) {
      for (let j = 0; j <= N * 3; j += 1) {
        const z = j * 2.0
        if (z > SIZE) continue
        p.box([SIZE, 0.045, 0.045], [SIZE / 2, y, z], null, 'steel_gray')
        p.box([0.045, 0.045, SIZE], [z, y, SIZE / 2], null, 'steel_gray')
      }
    }
  }

  // 顶部甩筋
  if (isTop) {
    for (let i = 0; i <= N; i += 1) {
      for (let j = 0; j <= N; j += 1) {
        for (const dx of [-1, 1]) {
          for (const dz of [-1, 1]) {
            p.box([0.03, 0.6, 0.03], [i * G + dx * COL * 0.28, top + 0.45, j * G + dz * COL * 0.28], null, 'rebar')
          }
        }
      }
    }
  }
}

// 屋面：女儿墙 + 屋面设备
function addRoof(p, top, finished) {
  if (!finished) return
  const h = 0.65
  p.box([SIZE + 0.2, h, 0.22], [SIZE / 2, top + h / 2, 0.11], null, 'concrete')
  p.box([SIZE + 0.2, h, 0.22], [SIZE / 2, top + h / 2, SIZE - 0.11], null, 'concrete')
  p.box([0.22, h, SIZE - 0.2], [0.11, top + h / 2, SIZE / 2], null, 'concrete')
  p.box([0.22, h, SIZE - 0.2], [SIZE - 0.11, top + h / 2, SIZE / 2], null, 'concrete')
  // 屋面水箱与楼梯间出屋面小间
  p.box([3.0, 2.2, 3.0], [SIZE - 3.5, top + 1.1, 3.5], null, 'wall_white')
  p.box([3.3, 0.12, 3.3], [SIZE - 3.5, top + 2.26, 3.5], null, 'roof_blue')
  p.cylinder(0.9, 1.2, [4.5, top + 0.6, SIZE - 4.5], null, 'galvanized', 12)
}

// 玻璃幕墙：只做南、东两面，表现"立面收尾阶段"
function addFacade(p, topFloorTop) {
  const y0 = BASE_TOP + STOREY * 2
  const y1 = topFloorTop
  const step = 1.5
  const off = 0.18

  for (const face of [
    { axis: 'x', fixed: 0, dir: -1 },
    { axis: 'z', fixed: SIZE, dir: 1 },
  ]) {
    for (let a = 0; a <= SIZE; a += step) {
      for (const [cy, hh] of [[y0, y1 - y0]]) {
        if (face.axis === 'x') {
          p.box([0.07, hh, 0.10], [a, (cy + hh / 2), face.fixed + face.dir * off], null, 'galvanized')
        } else {
          p.box([0.10, hh, 0.07], [face.fixed + face.dir * off, (cy + hh / 2), a], null, 'galvanized')
        }
      }
    }
    // 横框
    for (let y = y0; y <= y1; y += STOREY) {
      if (face.axis === 'x') {
        p.box([SIZE, 0.09, 0.10], [SIZE / 2, y, face.fixed + face.dir * off], null, 'galvanized')
      } else {
        p.box([0.10, 0.09, SIZE], [face.fixed + face.dir * off, y, SIZE / 2], null, 'galvanized')
      }
    }
    // 玻璃
    if (face.axis === 'x') {
      p.box([SIZE, y1 - y0, 0.03], [SIZE / 2, (y0 + y1) / 2, face.fixed + face.dir * off], null, 'glass')
    } else {
      p.box([0.03, y1 - y0, SIZE], [face.fixed + face.dir * off, (y0 + y1) / 2, SIZE / 2], null, 'glass')
    }
  }
}

// 顶层临边防护 + 密目安全网
function addEdgeGuard(p, top) {
  const railH = 1.2
  for (const y of [top + railH, top + railH * 0.5]) {
    p.box([SIZE, 0.05, 0.05], [SIZE / 2, y, 0], null, 'paint_red')
    p.box([SIZE, 0.05, 0.05], [SIZE / 2, y, SIZE], null, 'paint_red')
    p.box([0.05, 0.05, SIZE], [0, y, SIZE / 2], null, 'paint_red')
    p.box([0.05, 0.05, SIZE], [SIZE, y, SIZE / 2], null, 'paint_red')
  }
  for (let k = 0; k <= N * 2; k += 1) {
    const a = k * 3
    p.box([0.05, railH, 0.05], [a, top + railH / 2, 0], null, 'paint_red')
    p.box([0.05, railH, 0.05], [a, top + railH / 2, SIZE], null, 'paint_red')
    p.box([0.05, railH, 0.05], [0, top + railH / 2, a], null, 'paint_red')
    p.box([0.05, railH, 0.05], [SIZE, top + railH / 2, a], null, 'paint_red')
  }
  const netH = 1.8
  p.box([SIZE, netH, 0.02], [SIZE / 2, top - netH / 2, -0.02], null, 'net_green')
  p.box([SIZE, netH, 0.02], [SIZE / 2, top - netH / 2, SIZE + 0.02], null, 'net_green')
  p.box([0.02, netH, SIZE], [-0.02, top - netH / 2, SIZE / 2], null, 'net_green')
  p.box([0.02, netH, SIZE], [SIZE + 0.02, top - netH / 2, SIZE / 2], null, 'net_green')
}

function buildOne({ name, floors, constructionFloors, facade }) {
  const p = new Part(name)
  addBase(p)

  for (let lv = 0; lv < floors; lv += 1) {
    const z0 = BASE_TOP + lv * STOREY
    const isConstruction = lv >= floors - constructionFloors
    const isTop = lv === floors - 1
    addStructure(p, z0, isConstruction, isTop)

    if (!isConstruction) {
      addWalls(p, z0, lv)
      addStairs(p, z0)
      addInterior(p, z0, lv, lv === 0)
      // 内隔墙：首层分三间，上层分两间
      if (lv === 0) {
        addPartition(p, z0, 'z', 6.0, 0.6, 5.4)
        addPartition(p, z0, 'z', 12.0, 12.6, 17.4)
        addPartition(p, z0, 'x', 12.0, 6.6, 11.4)
      } else {
        addPartition(p, z0, 'z', 6.0, 0.6, 5.4)
        addPartition(p, z0, 'x', 9.0, 12.6, 17.4)
      }
    } else {
      addConstruction(p, z0, isTop, lv >= floors - 2)
      addEdgeGuard(p, z0 + STOREY + SLAB)
    }
  }

  const top = BASE_TOP + floors * STOREY
  addRoof(p, top, constructionFloors === 0)
  if (facade) addFacade(p, top)

  return p.build()
}

async function main() {
  const outDir = 'public/models/building_preview'
  fs.mkdirSync(outDir, { recursive: true })

  const configs = [
    { name: 'building_frame', floors: 3, constructionFloors: 0, facade: false },
    { name: 'building_frame_tall', floors: 5, constructionFloors: 2, facade: false },
    { name: 'building_frame_plus', floors: 9, constructionFloors: 6, facade: true },
  ]

  for (const cfg of configs) {
    const group = buildOne(cfg)
    const file = `${outDir}/${cfg.name}.glb`
    const bytes = await exportGLB(group, file)
    const stats = meshCount(group)
    console.log(`${cfg.name}: ${(bytes / 1024).toFixed(1)} KB, mesh ${stats.meshes}, 三角面 ${stats.triangles}`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
