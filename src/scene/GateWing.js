import * as THREE from 'three'

// 人行通道翼闸，两片挡板绕机箱上的铰链水平转；关着横在通道中间，打开跟通道平行

const OPEN_DEG = 90 // 转 90° 正好跟通道平行
const DURATION = 1.2 // 0 到 1 走完 1.2 秒
const SPEED_MIN = 0.2
const SPEED_MAX = 3.0

const smooth = (t) => {
  const k = Math.min(1, Math.max(0, t))
  return k * k * (3 - 2 * k)
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

export class GateWing {
  constructor(root) {
    this.root = root
    this.available = false
    this.warning = ''

    const parts = {}
    root.traverse((o) => {
      if (o.name) parts[o.name] = o
    })
    this.wingL = parts.SiteGate_WingL
    this.wingR = parts.SiteGate_WingR

    if (!this.wingL || !this.wingR) {
      this.warning = '人行通道翼板节点缺失（需要 SiteGate_WingL / SiteGate_WingR）'
      console.warn('[GateWing]', this.warning)
      return
    }

    this.open = false
    this.k = 0
    this.speed = 1
    this.applyPose()
    this.available = true
  }

  get state() {
    return {
      available: this.available,
      open: this.open,
      deg: OPEN_DEG * smooth(this.k),
      maxDeg: OPEN_DEG,
      speed: this.speed,
    }
  }

  toggle() {
    this.open = !this.open
    return this.open
  }

  setSpeed(v) {
    this.speed = clamp(v, SPEED_MIN, SPEED_MAX)
    return this.speed
  }

  reset() {
    this.open = false
    this.speed = 1
  }

  update(dt) {
    if (!this.available) return
    const target = this.open ? 1 : 0
    const step = (dt * this.speed) / DURATION
    if (this.k < target) this.k = Math.min(target, this.k + step)
    else if (this.k > target) this.k = Math.max(target, this.k - step)
    this.applyPose()
  }

  // 都往通道内侧 -Z 转，转完跟人走的方向平行
  applyPose() {
    const rad = THREE.MathUtils.degToRad(OPEN_DEG * smooth(this.k))
    this.wingL.rotation.y = rad
    this.wingR.rotation.y = -rad
  }
}
