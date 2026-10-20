import * as THREE from 'three'

// 南侧围挡西段（大门左侧）的智慧工地信息大屏。
// 幅宽控制在 3 块围挡板以内，左端不越过场地最左侧围栏（x=-55），朝场外。

const SCREEN_W = 6.0
const SCREEN_H = 1.76
const CENTER_X = -48.45
const CENTER_Y = (0.34 + 2.10) / 2
const WALL_Z = 55.06 // 南侧围挡外侧（+Z）立柱表面
const OUT = 1

const CANVAS_W = 1536
const CANVAS_H = 432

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

  // 顶部标题栏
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

  const colL = 18
  const colR = 660

  // 左：建筑蓝图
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
  // 塔吊示意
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
  // 尺寸标注
  ctx.strokeStyle = 'rgba(150, 200, 225, .7)'
  ctx.beginPath()
  ctx.moveTo(bx, by + bh + 12)
  ctx.lineTo(bx + bw, by + bh + 12)
  ctx.stroke()
  ctx.fillStyle = 'rgba(170, 215, 238, .9)'
  ctx.font = '13px Consolas, monospace'
  ctx.textAlign = 'center'
  ctx.fillText('18.0 m  ×  18.0 m   9F', bx + bw / 2, by + bh + 28)

  // 左：项目概况
  ctx.textAlign = 'left'
  ctx.fillStyle = '#4fd8c4'
  ctx.font = 'bold 17px "Microsoft YaHei", sans-serif'
  ctx.fillText('项目概况  PROJECT', colL, 306)

  const rows = [
    ['地点', '示范新区 · 中央商务区 A 地块'],
    ['建筑', '4 栋现浇框架楼 · 总建筑面积 3.2 万㎡'],
    ['承包商', '示范工程建设集团（总承包）'],
    ['作业人数', '86 人（管理 12 · 作业 74）'],
    ['天气', '晴 26℃ · 东南风 2 级'],
  ]
  rows.forEach(([k, v], i) => {
    const y = 334 + i * 22
    ctx.fillStyle = '#5f93b5'
    ctx.font = '14px "Microsoft YaHei", sans-serif'
    ctx.fillText(k, colL, y)
    ctx.fillStyle = '#cfe6f4'
    ctx.font = '14px "Microsoft YaHei", sans-serif'
    ctx.fillText(v, colL + 76, y)
  })

  // 右：机械数量
  ctx.fillStyle = '#4fd8c4'
  ctx.font = 'bold 17px "Microsoft YaHei", sans-serif'
  ctx.fillText('机械与安全  MACHINERY & SAFETY', colR, 78)

  const stats = [
    ['卡车', '16', '#ffd166'],
    ['挖机', '3', '#ffb347'],
    ['搅拌车', '2', '#7fd7ff'],
  ]
  stats.forEach(([label, num, color], i) => {
    const x = colR + i * 170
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

  // 底部安全标语条，填满剩余高度
  ctx.fillStyle = 'rgba(20, 62, 92, .85)'
  ctx.fillRect(colR, 340, w - colR - 18, 66)
  ctx.fillStyle = '#9fe8c8'
  ctx.font = 'bold 21px "Microsoft YaHei", sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('安全第一 · 预防为主 · 综合治理', colR + (w - colR - 18) / 2, 374)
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

  // 背板：贴在围挡外侧立柱表面，厚度 0.04，略微嵌入柱子避免共面
  const back = new THREE.Mesh(
    new THREE.BoxGeometry(SCREEN_W + 0.04, SCREEN_H + 0.08, 0.04),
    new THREE.MeshStandardMaterial({ color: 0x1b252e, roughness: 0.8, metalness: 0.2 })
  )
  back.position.set(CENTER_X, CENTER_Y, WALL_Z + OUT * 0.01)
  group.add(back)

  // 屏幕本体，朝场外 +Z
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(SCREEN_W - 0.10, SCREEN_H - 0.10),
    new THREE.MeshBasicMaterial({ map: tex })
  )
  screen.position.set(CENTER_X, CENTER_Y, WALL_Z + OUT * 0.035)
  screen.name = 'InfoScreenPanel'
  group.add(screen)

  // 四边铝型材边框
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

  // 顶部灯带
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

  const timer = setInterval(() => {
    drawScreen(ctx, CANVAS_W, CANVAS_H)
    tex.needsUpdate = true
  }, 60000)
  group.userData.dispose = () => clearInterval(timer)

  return group
}
