import * as THREE from 'three'

// 南侧围挡西段（大门左边）的信息大屏，宽度不超 3 块板，左端别越过 x=-55，朝场外

const SCREEN_W = 6.0
const SCREEN_H = 1.76
const CENTER_X = -48.45
const CENTER_Y = (0.34 + 2.10) / 2
const WALL_Z = 55.06 // 南侧围挡外柱面，+Z 那侧
const OUT = 1

const CANVAS_W = 1536
const CANVAS_H = 432

// 大屏上的施工进度数据（和场景里的模型层数对应）
export const CONSTRUCTION_PROGRESS = {
  overall: 52,
  floorsDone: 21,
  floorsTotal: 40,
  planDays: 273,
  daysDone: 115,
  node: '4 号楼主体封顶，屋面待浇筑层施工中',
  buildings: [
    { name: '1 号楼（加高）', sub: '主体结构 5 / 10 层', pct: 50, color: '#4fd8c4' },
    { name: '2 号楼', sub: '主体结构 3 / 10 层', pct: 30, color: '#4fd8c4' },
    { name: '3 号楼', sub: '主体结构 3 / 10 层', pct: 30, color: '#4fd8c4' },
    { name: '4 号楼', sub: '主体结构 10 / 10 层 · 屋面施工', pct: 100, color: '#ffd166' },
  ],
}

function drawScreen(ctx, w, h) {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const clock = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}  ${pad(now.getHours())}:${pad(now.getMinutes())}`

  ctx.fillStyle = '#081a28'
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = 'rgba(62, 132, 170, .16)'
  ctx.lineWidth = 1
  for (let x = 0; x < w; x += 32) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
    ctx.stroke()
  }
  for (let y = 0; y < h; y += 32) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()
  }

  // 顶栏
  ctx.fillStyle = 'rgba(18, 58, 86, .88)'
  ctx.fillRect(0, 0, w, 50)
  ctx.fillStyle = '#4fd8c4'
  ctx.fillRect(0, 49, w, 2)
  ctx.font = 'bold 26px "Microsoft YaHei", sans-serif'
  ctx.fillStyle = '#eaf6ff'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText('智慧工地 · 数字孪生管控中心', 18, 25)
  ctx.textAlign = 'right'
  ctx.fillStyle = '#8fd8ff'
  ctx.font = 'bold 18px Consolas, monospace'
  ctx.fillText(clock, w - 18, 25)

  /* ---------------- 左列：建筑蓝图 + 项目概况 ---------------- */
  const colL = 18
  ctx.textAlign = 'left'
  ctx.fillStyle = '#4fd8c4'
  ctx.font = 'bold 17px "Microsoft YaHei", sans-serif'
  ctx.fillText('建筑蓝图  BLUEPRINT', colL, 78)

  const bx = colL + 10
  const by = 96
  const bw = 300
  const bh = 152
  ctx.strokeStyle = 'rgba(120, 200, 240, .9)'
  ctx.lineWidth = 2
  ctx.strokeRect(bx, by, bw, bh)
  ctx.strokeStyle = 'rgba(90, 170, 210, .75)'
  ctx.lineWidth = 1
  for (let i = 1; i < 7; i += 1) {
    const y = by + (bh / 7) * i
    ctx.beginPath()
    ctx.moveTo(bx, y)
    ctx.lineTo(bx + bw, y)
    ctx.stroke()
  }
  for (let i = 0; i < 7; i += 1) {
    for (let j = 0; j < 5; j += 1) {
      ctx.strokeRect(bx + 16 + j * 56, by + 10 + i * 20, 34, 11)
    }
  }
  ctx.strokeStyle = 'rgba(255, 196, 80, .9)'
  ctx.beginPath()
  ctx.moveTo(bx + bw + 24, by + bh)
  ctx.lineTo(bx + bw + 24, by + 8)
  ctx.lineTo(bx + bw + 2, by + 28)
  ctx.lineTo(bx + bw + 96, by + 28)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(bx + bw + 96, by + 28)
  ctx.lineTo(bx + bw + 96, by + 66)
  ctx.stroke()
  ctx.strokeStyle = 'rgba(150, 200, 225, .7)'
  ctx.beginPath()
  ctx.moveTo(bx, by + bh + 10)
  ctx.lineTo(bx + bw, by + bh + 10)
  ctx.stroke()
  ctx.fillStyle = 'rgba(170, 215, 238, .9)'
  ctx.font = '13px Consolas, monospace'
  ctx.textAlign = 'center'
  ctx.fillText('18.0 m  ×  18.0 m   9F', bx + bw / 2, by + bh + 24)

  ctx.textAlign = 'left'
  ctx.fillStyle = '#4fd8c4'
  ctx.font = 'bold 17px "Microsoft YaHei", sans-serif'
  ctx.fillText('项目概况  PROJECT', colL, 290)

  const rows = [
    ['地点', '示范新区 · 中央商务区 A 地块'],
    ['建筑', '4 栋现浇框架楼 · 总建筑面积 3.2 万㎡'],
    ['承包商', '示范工程建设集团（总承包）'],
    ['作业人数', '36 人（6 类工种 · 7 个作业区）'],
    ['天气', '晴 26℃ · 东南风 2 级'],
  ]
  rows.forEach(([k, v], i) => {
    const y = 316 + i * 21
    ctx.fillStyle = '#5f93b5'
    ctx.font = '14px "Microsoft YaHei", sans-serif'
    ctx.fillText(k, colL, y)
    ctx.fillStyle = '#cfe6f4'
    ctx.font = '14px "Microsoft YaHei", sans-serif'
    ctx.fillText(v, colL + 76, y)
  })

  /* ---------------- 中列：施工进度（新增） ---------------- */
  const colM = 492
  ctx.textAlign = 'left'
  ctx.fillStyle = '#4fd8c4'
  ctx.font = 'bold 17px "Microsoft YaHei", sans-serif'
  ctx.fillText('施工进度  PROGRESS', colM, 78)

  // 总体进度大数字
  ctx.fillStyle = '#7fa6bd'
  ctx.font = '14px "Microsoft YaHei", sans-serif'
  ctx.fillText('总体进度', colM, 102)
  ctx.fillStyle = '#ffd166'
  ctx.font = 'bold 54px Consolas, monospace'
  ctx.fillText(`${CONSTRUCTION_PROGRESS.overall}%`, colM, 142)

  const barX = 666
  const barW = 338
  const barY = 124
  const barH = 16
  ctx.fillStyle = 'rgba(18, 58, 86, .92)'
  ctx.fillRect(barX, barY, barW, barH)
  const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0)
  grad.addColorStop(0, '#2fb7a6')
  grad.addColorStop(0.72, '#7fe3c9')
  grad.addColorStop(1, '#ffd166')
  ctx.fillStyle = grad
  ctx.fillRect(barX, barY, barW * (CONSTRUCTION_PROGRESS.overall / 100), barH)
  ctx.strokeStyle = 'rgba(120, 200, 240, .55)'
  ctx.lineWidth = 1
  ctx.strokeRect(barX + 0.5, barY + 0.5, barW - 1, barH - 1)
  // 进度刻度线
  ctx.strokeStyle = 'rgba(8, 26, 40, .55)'
  for (let i = 1; i < 4; i += 1) {
    const x = barX + (barW / 4) * i
    ctx.beginPath()
    ctx.moveTo(x, barY + 2)
    ctx.lineTo(x, barY + barH - 2)
    ctx.stroke()
  }
  ctx.fillStyle = '#8fb6cd'
  ctx.font = '13px "Microsoft YaHei", sans-serif'
  ctx.fillText(`主体结构已完成 ${CONSTRUCTION_PROGRESS.floorsDone} / ${CONSTRUCTION_PROGRESS.floorsTotal} 层 · 已完成 ${CONSTRUCTION_PROGRESS.daysDone} / ${CONSTRUCTION_PROGRESS.planDays} 天`, barX, 164)

  // 四栋楼分项进度
  const rowY0 = 186
  const rowStep = 46
  const rowBarW = 436
  CONSTRUCTION_PROGRESS.buildings.forEach((b, i) => {
    const y = rowY0 + i * rowStep
    ctx.textAlign = 'left'
    ctx.fillStyle = '#d9edf8'
    ctx.font = 'bold 16px "Microsoft YaHei", sans-serif'
    ctx.fillText(b.name, colM, y)
    ctx.fillStyle = '#8fb6cd'
    ctx.font = '13px "Microsoft YaHei", sans-serif'
    ctx.fillText(b.sub, colM + 178, y)
    ctx.textAlign = 'right'
    ctx.fillStyle = b.color
    ctx.font = 'bold 18px Consolas, monospace'
    ctx.fillText(`${b.pct}%`, colM + 508, y)
    ctx.textAlign = 'left'
    ctx.fillStyle = 'rgba(18, 58, 86, .92)'
    ctx.fillRect(colM, y + 12, rowBarW, 10)
    ctx.fillStyle = b.color
    ctx.fillRect(colM, y + 12, rowBarW * (b.pct / 100), 10)
    ctx.strokeStyle = 'rgba(120, 200, 240, .35)'
    ctx.lineWidth = 1
    ctx.strokeRect(colM + 0.5, y + 12.5, rowBarW - 1, 9)
  })

  // 当前节点
  const nodeY = 382
  ctx.fillStyle = 'rgba(20, 62, 92, .82)'
  ctx.fillRect(colM, nodeY, 508, 34)
  ctx.fillStyle = '#ffd166'
  ctx.beginPath()
  ctx.arc(colM + 16, nodeY + 17, 4, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#e6f2fb'
  ctx.font = 'bold 15px "Microsoft YaHei", sans-serif'
  ctx.fillText(`当前节点：${CONSTRUCTION_PROGRESS.node}`, colM + 28, nodeY + 17)

  /* ---------------- 右列：机械与安全 ---------------- */
  const colR = 1032
  ctx.textAlign = 'left'
  ctx.fillStyle = '#4fd8c4'
  ctx.font = 'bold 17px "Microsoft YaHei", sans-serif'
  ctx.fillText('机械与安全  MACHINERY & SAFETY', colR, 78)

  const stats = [
    ['卡车', '16', '#ffd166'],
    ['挖机', '3', '#ffb347'],
    ['搅拌车', '2', '#7fd7ff'],
  ]
  stats.forEach(([label, num, color], i) => {
    const x = colR + i * 150
    ctx.fillStyle = color
    ctx.font = 'bold 52px Consolas, monospace'
    ctx.fillText(num, x, 132)
    ctx.fillStyle = '#7fa6bd'
    ctx.font = '16px "Microsoft YaHei", sans-serif'
    ctx.fillText(label, x, 164)
  })

  ctx.fillStyle = '#9fe8c8'
  ctx.font = 'bold 18px "Microsoft YaHei", sans-serif'
  ctx.fillText('今日安全目标：零事故 · 风险等级 低', colR, 208)

  ctx.fillStyle = '#ffd166'
  ctx.font = 'bold 17px "Microsoft YaHei", sans-serif'
  ctx.fillText('安全提示', colR, 248)
  ctx.fillStyle = '#cfe6f4'
  ctx.font = '15px "Microsoft YaHei", sans-serif'
  ctx.fillText('进入现场请正确佩戴安全帽、系好帽带；', colR, 278)
  ctx.fillText('临边洞口注意防护，禁止高空抛物。', colR, 306)

  const bannerW = 486
  ctx.fillStyle = 'rgba(20, 62, 92, .85)'
  ctx.fillRect(colR, 340, bannerW, 66)
  ctx.fillStyle = '#9fe8c8'
  ctx.font = 'bold 21px "Microsoft YaHei", sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('安全第一 · 预防为主 · 综合治理', colR + bannerW / 2, 374)
}

export function buildInfoScreen() {
  const group = new THREE.Group()
  group.name = '智慧工地信息大屏'
  group.userData.source = 'infoscreen'
  group.userData.label = '智慧工地信息大屏'

  const canvas = document.createElement('canvas')
  canvas.width = CANVAS_W
  canvas.height = CANVAS_H
  const ctx = canvas.getContext('2d')
  drawScreen(ctx, CANVAS_W, CANVAS_H)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8

  // 背板贴柱面，往里嵌一点，防共面
  const back = new THREE.Mesh(
    new THREE.BoxGeometry(SCREEN_W + 0.04, SCREEN_H + 0.08, 0.04),
    new THREE.MeshStandardMaterial({ color: 0x1b252e, roughness: 0.8, metalness: 0.2 })
  )
  back.position.set(CENTER_X, CENTER_Y, WALL_Z + OUT * 0.01)
  group.add(back)

  // 屏面朝场外 +Z
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(SCREEN_W - 0.10, SCREEN_H - 0.10),
    new THREE.MeshBasicMaterial({ map: tex })
  )
  screen.position.set(CENTER_X, CENTER_Y, WALL_Z + OUT * 0.035)
  screen.name = 'InfoScreenPanel'
  group.add(screen)

  const frameMat = new THREE.MeshStandardMaterial({ color: 0x3a4650, roughness: 0.55, metalness: 0.6 })
  const rim = 0.08
  const frameDepth = 0.07
  const bars = [
    [SCREEN_W, rim, frameDepth, CENTER_X, CENTER_Y + SCREEN_H / 2 - rim / 2, WALL_Z + OUT * 0.03],
    [SCREEN_W, rim, frameDepth, CENTER_X, CENTER_Y - SCREEN_H / 2 + rim / 2, WALL_Z + OUT * 0.03],
    [rim, SCREEN_H, frameDepth, CENTER_X - SCREEN_W / 2 + rim / 2, CENTER_Y, WALL_Z + OUT * 0.03],
    [rim, SCREEN_H, frameDepth, CENTER_X + SCREEN_W / 2 - rim / 2, CENTER_Y, WALL_Z + OUT * 0.03],
  ]
  for (const [w, h, d, x, y, z] of bars) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), frameMat)
    bar.position.set(x, y, z)
    group.add(bar)
  }

  const lamp = new THREE.Mesh(
    new THREE.BoxGeometry(SCREEN_W - 0.12, 0.05, 0.05),
    new THREE.MeshStandardMaterial({ color: 0xfaf5db, emissive: 0x8ad8ff, emissiveIntensity: 0.8 })
  )
  lamp.position.set(CENTER_X, CENTER_Y + SCREEN_H / 2 - 0.06, WALL_Z + OUT * 0.06)
  group.add(lamp)

  group.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = true
    o.receiveShadow = true
  })
  screen.castShadow = false
  screen.receiveShadow = false

  const redraw = () => {
    drawScreen(ctx, CANVAS_W, CANVAS_H)
    tex.needsUpdate = true
  }
  const timer = setInterval(redraw, 60000)
  group.userData.progress = CONSTRUCTION_PROGRESS
  group.userData.redraw = redraw
  group.userData.dispose = () => clearInterval(timer)

  return group
}
