import * as THREE from 'three'
import {
  PLACEMENTS,
  FENCE_RUNS,
  BILLBOARD_RULE,
  LAMP_RUNS,
  LAMP_MODEL,
  LAMP_SPACING,
} from '../config/layout.js'
import { buildFence } from './Fence.js'
import { buildInfoScreen } from './InfoScreen.js'

// 按 layout.js 的布置表把各 .glb 摆进场地，围挡和路灯沿走向自动铺
export class SiteBuilder {
  constructor(viewer, assets) {
    this.viewer = viewer
    this.assets = assets
    this.objects = []
    this.machines = [] // 带交互动画的机械
    this.lampKeys = new Set() // 四角灯位去重

    // 模型统一挂在 SiteRoot 下，方便整体取包围盒、也方便建碰撞世界
    this.root = new THREE.Group()
    this.root.name = 'SiteRoot'
    viewer.scene.add(this.root)
  }

  build() {
    for (const item of PLACEMENTS) this.place(item)

    // 路灯会落进东北角宿舍，先记下生活区范围，布灯时跳过
    this.lampExclude = this.objects
      .filter((obj) => obj.userData.source === 'labor_camp.glb')
      .map((obj) => new THREE.Box3().setFromObject(obj))

    const fence = buildFence(FENCE_RUNS, BILLBOARD_RULE)
    this.root.add(fence.group)
    this.objects.push(fence.group)
    for (const ad of fence.billboards) {
      this.root.add(ad)
      this.objects.push(ad)
    }

    for (const run of LAMP_RUNS) this.addLampRun(run)

    // 西侧围挡内的智慧工地信息大屏
    const infoScreen = buildInfoScreen()
    this.root.add(infoScreen)
    this.objects.push(infoScreen)

    // 大门招牌文字：GLB 里没有字体资源，运行时用 CanvasTexture 叠一层灯箱字
    const gate = this.objects.find((o) => o.userData.source === 'site_gate.glb')
    if (gate) addGateSignText(gate)

    // 4 号楼首层入口：门框 + 双扇门，供 BuildingDoor 控制器驱动
    const building4 = this.objects.find((o) => o.userData.source === 'building_frame_plus.glb')
    if (building4) addBuilding4Entrance(building4)

    return this.objects
  }

  place({ file, label, position, rotationY = 0, rotationX = 0, rotationZ = 0,
          scale = null, castShadow = true, interactive = null }) {
    const obj = this.assets.clone(file)
    if (!obj) return null

    obj.name = label
    obj.position.set(position[0], position[1], position[2])
    // rotationX 侧倾、rotationZ 俯仰（搅拌车按地面坡度斜放）
    obj.rotation.set(rotationX, rotationY, rotationZ)
    // 土堆这类单位尺寸模型靠缩放定大小：x/z 底半径、y 堆高
    if (scale) obj.scale.set(scale[0], scale[1], scale[2])
    obj.userData.source = file
    obj.userData.label = label
    if (interactive) obj.userData.interactive = interactive

    applyShadowFlags(obj, castShadow)
    this.root.add(obj)
    this.objects.push(obj)
    if (interactive) this.machines.push(obj)
    return obj
  }

  // 沿走向等距布灯，灯臂朝场内
  addLampRun({ from, to }) {
    const a = new THREE.Vector2(from[0], from[1])
    const b = new THREE.Vector2(to[0], to[1])
    const delta = b.clone().sub(a)
    const length = delta.length()
    if (length < 1) return

    const dir = delta.clone().normalize()
    const count = Math.max(1, Math.round(length / LAMP_SPACING))
    const spacing = length / count

    // 走向的法线，取指向场地中心的一侧
    let nx = -dir.y
    let nz = dir.x
    const mid = a.clone().addScaledVector(dir, length / 2)
    if (nx * -mid.x + nz * -mid.y < 0) {
      nx = -nx
      nz = -nz
    }
    // 局部 +X 对齐法线，反解绕 Y 角
    const rotY = Math.atan2(-nz, nx)

    for (let i = 0; i <= count; i += 1) {
      const px = a.x + dir.x * i * spacing
      const pz = a.y + dir.y * i * spacing

      // 四角相邻两段共用点，只摆一盏
      const key = `${Math.round(px * 100)}|${Math.round(pz * 100)}`
      if (this.lampKeys.has(key)) continue
      this.lampKeys.add(key)

      // 落进生活区的灯位跳过，免得灯杆插进宿舍
      if (this.lampExclude?.some((b) => (
        px > b.min.x && px < b.max.x && pz > b.min.z && pz < b.max.z
      ))) continue

      const obj = this.assets.clone(LAMP_MODEL)
      if (!obj) return

      obj.name = '路灯'
      obj.position.set(px, 0, pz)
      obj.rotation.y = rotY
      obj.userData.source = LAMP_MODEL
      obj.userData.label = '路灯'

      applyShadowFlags(obj, true)
      this.root.add(obj)
      this.objects.push(obj)
    }
  }

  // 整个工地的包围盒，用来自动取景
  getBounds() {
    this.root.updateMatrixWorld(true)
    const box = new THREE.Box3()
    for (const obj of this.objects) box.expandByObject(obj)
    return box
  }
}

function applyShadowFlags(obj, castShadow) {
  obj.traverse((child) => {
    if (!child.isMesh) return
    child.castShadow = castShadow
    child.receiveShadow = true
  })
}

// 4 号楼首层入口门：门框嵌进南立面，双扇门向楼内开
// 楼栋局部坐标：X 0~18、Z -18~0，南立面在 Z=0；门放在 6~12 柱跨内、避开窗洞
function addBuilding4Entrance(obj) {
  if (obj.getObjectByName('Building4_Entrance')) return

  const group = new THREE.Group()
  group.name = 'Building4_Entrance'

  // 入口平台标高 0.60，门从平台面起算，避免下半截被台阶埋住
  const baseY = 0.6
  const cx = 9.0
  const doorW = 3.0
  const doorH = 2.0
  const half = doorW / 2
  const zFrame = -0.13

  const frameMat = new THREE.MeshStandardMaterial({ color: 0x6b737a, roughness: 0.65, metalness: 0.25 })
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x38619e, roughness: 0.55, metalness: 0.2 })
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x9fc8da, roughness: 0.15, metalness: 0, transparent: true, opacity: 0.35, side: THREE.DoubleSide,
  })
  const handleMat = new THREE.MeshStandardMaterial({ color: 0xbdc2c7, roughness: 0.35, metalness: 0.7 })

  const box = (mat, w, h, d, x, y, z, parent = group) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }

  // 门框：两侧竖框 + 上框 + 门槛，整体嵌入墙面 0.04m
  box(frameMat, 0.12, doorH, 0.14, cx - half - 0.06, baseY + doorH / 2, zFrame)
  box(frameMat, 0.12, doorH, 0.14, cx + half + 0.06, baseY + doorH / 2, zFrame)
  box(frameMat, doorW + 0.24, 0.12, 0.14, cx, baseY + doorH - 0.06, zFrame)
  box(frameMat, doorW + 0.24, 0.06, 0.26, cx, baseY + 0.03, zFrame)
  // 门前踏步：补上门框底部与入口平台之间的高差
  box(frameMat, doorW + 0.5, 0.36, 0.5, cx, 0.42, -0.02)

  const leafW = doorW / 2 - 0.015
  const leafH = doorH - 0.08
  const zLeaf = -0.15

  const makeLeaf = (name, hingeX, dir) => {
    const g = new THREE.Group()
    g.name = name
    g.position.set(hingeX, 0, zLeaf)

    const x0 = dir > 0 ? 0.04 : -leafW + 0.04
    const x1 = x0 + leafW - 0.08
    const cxl = (x0 + x1) / 2

    box(leafMat, leafW, 0.08, 0.06, cxl, baseY + leafH - 0.04, 0, g)
    box(leafMat, leafW, 0.08, 0.06, cxl, baseY + 0.04, 0, g)
    box(leafMat, 0.08, leafH, 0.06, x0 + 0.04, baseY + leafH / 2, 0, g)
    box(leafMat, 0.08, leafH, 0.06, x1 - 0.04, baseY + leafH / 2, 0, g)
    box(leafMat, leafW - 0.16, 0.06, 0.06, cxl, baseY + leafH * 0.45, 0, g)
    box(glassMat, leafW - 0.22, leafH - 0.24, 0.02, cxl, baseY + leafH / 2, 0, g)
    box(handleMat, 0.04, 0.28, 0.04, dir > 0 ? x1 - 0.12 : x0 + 0.12, baseY + 1.05, 0.05, g)

    return g
  }

  group.add(makeLeaf('Building4_DoorL', cx - half, 1))
  group.add(makeLeaf('Building4_DoorR', cx + half, -1))

  obj.add(group)
}

// 大门门楣招牌文字。GLB 只做蓝底与铝框，字体在这里绘制，避免模型里缺贴图
function addGateSignText(gate) {
  if (gate.getObjectByName('GateSignText')) return

  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#f2f6fa'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = 'bold 112px "Microsoft YaHei", "PingFang SC", sans-serif'
  ctx.fillText('安全文明施工 · 品质筑造未来', 1024, 132)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8

  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(9.5, 1.02),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
  )
  mesh.name = 'GateSignText'
  // 招牌蓝板在模型局部 z=0，正面朝场地外 +Z；留 15mm 间隙避免与蓝板共面
  mesh.position.set(0, 5.06, 0.135)
  gate.add(mesh)
}
