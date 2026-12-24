import * as THREE from 'three'

// 大门开合。SiteGate_LeafL 的原点在门洞西端铰链，局部 +X 指向门洞中间，右扇镜像；模型按关门姿态建，0° 关、OPEN_DEG 开

// 开到 88° 就停，贴平会插进门柱和围挡
const OPEN_DEG = 88
// 0 到 1 走完 2 秒
const DURATION = 2.0
const SPEED_MIN = 0.2
const SPEED_MAX = 3.0

const smooth = (t) => {
  const k = Math.min(1, Math.max(0, t))
  return k * k * (3 - 2 * k)
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

export class SiteGate {
  constructor(root) {
    this.root = root
    this.available = false
    this.warning = ''

    const parts = {}
    root.traverse((o) => {
      if (o.name) parts[o.name] = o
    })
    this.leafL = parts.SiteGate_LeafL
    this.leafR = parts.SiteGate_LeafR

    if (!this.leafL || !this.leafR) {
      this.warning = '大门开合节点缺失（需要 SiteGate_LeafL / SiteGate_LeafR）'
      console.warn('[SiteGate]', this.warning, Object.keys(parts))
      return
    }

    this.open = false // 手动按钮的目标状态，不是当前姿态
    this.sensorOpen = false // 车辆感应触发的开门请求
    this.k = 0 // 0 关 1 开
    this.speed = 1

    this.applyPose()
    this.available = true
  }

  // 面板读状态用的，open 是最终要开还是关（手动或感应任一为真就开）
  get state() {
    return {
      available: this.available,
      open: this.open || this.sensorOpen,
      manualOpen: this.open,
      sensorOpen: this.sensorOpen,
      deg: OPEN_DEG * smooth(this.k),
      maxDeg: OPEN_DEG,
      speed: this.speed,
    }
  }

  toggle() {
    this.open = !this.open
    return this.open || this.sensorOpen
  }

  // 车辆感应：来车时自动抬杆，车走后再自动落杆
  setSensor(active) {
    const next = !!active
    if (!this.available || this.sensorOpen === next) return this.sensorOpen
    this.sensorOpen = next
    return this.sensorOpen
  }

  // 只动速度不动相位，不会跳
  setSpeed(v) {
    this.speed = clamp(v, SPEED_MIN, SPEED_MAX)
    return this.speed
  }

  // 关门顺手把速度复位，让 update 缓动回去，别硬切
  reset() {
    this.open = false
    this.sensorOpen = false
    this.speed = 1
  }

  update(dt) {
    if (!this.available) return

    const target = this.open || this.sensorOpen ? 1 : 0
    const step = (dt * this.speed) / DURATION
    if (this.k < target) this.k = Math.min(target, this.k + step)
    else if (this.k > target) this.k = Math.max(target, this.k - step)

    this.applyPose()
  }

  // 左扇 +θ、右扇 -θ，都往场里摆
  applyPose() {
    const rad = THREE.MathUtils.degToRad(OPEN_DEG * smooth(this.k))
    this.leafL.rotation.y = rad
    this.leafR.rotation.y = -rad
  }
}
