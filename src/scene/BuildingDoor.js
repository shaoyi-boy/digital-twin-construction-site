import * as THREE from 'three'

// 4 号楼首层双扇平开门，绕门框两侧铰链往楼里开
// 门扇是 SiteBuilder 摆楼栋时挂上去的，节点名写死，这里按名字找

const OPEN_DEG = 85 // 留点余量，别贴死墙面
const DURATION = 1.8 // 0 到 1 走完 1.8 秒
const SPEED_MIN = 0.2
const SPEED_MAX = 3.0

const smooth = (t) => {
  const k = Math.min(1, Math.max(0, t))
  return k * k * (3 - 2 * k)
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

export class BuildingDoor {
  constructor(root) {
    this.root = root
    this.available = false
    this.warning = ''

    const parts = {}
    root.traverse((o) => {
      if (o.name) parts[o.name] = o
    })
    this.leafL = parts.Building4_DoorL
    this.leafR = parts.Building4_DoorR

    if (!this.leafL || !this.leafR) {
      this.warning = '4 号楼门扇节点缺失（需要 Building4_DoorL / Building4_DoorR）'
      console.warn('[BuildingDoor]', this.warning)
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

  // 楼栋局部 Z -18~0，南立面 Z=0，室内在 -Z，所以两扇都往 -Z 摆
  applyPose() {
    const rad = THREE.MathUtils.degToRad(OPEN_DEG * smooth(this.k))
    this.leafL.rotation.y = rad
    this.leafR.rotation.y = -rad
  }
}
