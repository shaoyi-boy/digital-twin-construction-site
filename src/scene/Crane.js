import * as THREE from 'three'

// 回转、变幅、升降各走各的缓动

const DEG = 180 / Math.PI

// 模型里各节点的基准尺寸
const ROPE_BASE = 11.0 // 钢丝绳基准长度（沿局部 Z）
const ROPE_TOP_Y = 0.35 // 绳顶在 Slew 局部里的高度
const SLEW_AXIS = 'y' // 回转轴 = 节点局部 Y

// 别让吊钩插地或顶到小车
const ROPE_MIN = 3.0
const ROPE_MAX = 28.0

// 外侧取大臂臂尖，模型里量的
const TROLLEY_MIN = 2.5

// 回转额定 4°/s，起停各 2s 匀加减速
const SLEW_VMAX = 4.0
const SLEW_RAMP = 2.0

// 升降 / 变幅目标值平滑的时间常数
const HOIST_TAU = 0.4
const TROLLEY_TAU = 0.5

const TROLLEY_PERIOD = 24.0

const SPEED_MIN = 0.2
const SPEED_MAX = 3.0

const smooth = (t) => {
  const k = Math.min(1, Math.max(0, t))
  return k * k * (3 - 2 * k)
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

export class Crane {
  constructor(root) {
    this.root = root
    this.available = false
    this.warning = ''
    this.ropeMin = ROPE_MIN
    this.ropeMax = ROPE_MAX

    const parts = {}
    root.traverse((o) => {
      if (o.name) parts[o.name] = o
    })
    this.slew = parts.TowerCrane_Slew
    this.trolley = parts.TowerCrane_Trolley
    this.hookBlock = parts.TowerCrane_HookBlock
    this.rope = parts.TowerCrane_HookRope

    if (!this.slew || !this.trolley || !this.hookBlock || !this.rope) {
      this.warning =
        '塔吊动画节点缺失（需要 TowerCrane_Slew / _Trolley / _HookRope / _HookBlock）'
      console.warn('[Crane]', this.warning, Object.keys(parts))
      return
    }

    // 块顶到钩底，拿来估离地高度
    this.hookLow = hookLowLocal(this.hookBlock)
    this.slewY = this.slew.position.y // 回转中心离地高度（≈38.9m）

    this.trolleyMin = TROLLEY_MIN
    this.trolleyMax = jibTipX(root, this.slew)

    this.slewOn = false
    this.slewSpeed = 0 // 当前角速度 °/s
    this.slewAngle = 0 // 累计转角 rad

    // 小车在 Slew 局部的 X 就是幅度
    this.trolleyR = clamp(this.trolley.position.x, this.trolleyMin, this.trolleyMax)
    this.trolleyTarget = this.trolleyR
    this.trolleyAuto = false
    this.trolleyAutoTime = 0

    this.ropeLen = ROPE_MIN
    this.hoistTarget = ROPE_MIN

    this.hoistAuto = false
    this.hoistAutoTime = 0

    this.mul = { slew: 1, trolley: 1, hoist: 1 }

    this.trolleyHome = this.trolleyR
    this.ropeHome = this.ropeLen

    this.applyPose()
    this.available = true
  }

  get state() {
    return {
      available: this.available,
      slewOn: this.slewOn,
      slewSpeed: this.slewSpeed,
      slewDeg: this.slewAngle * DEG,
      trolleyR: this.trolleyR,
      trolleyMin: this.trolleyMin,
      trolleyMax: this.trolleyMax,
      trolleyAuto: this.trolleyAuto,
      ropeLen: this.ropeLen,
      ropeMin: this.ropeMin,
      ropeMax: this.ropeMax,
      hoistAuto: this.hoistAuto,
      hookHeight: this.hookHeight(),
      mul: { slew: this.mul.slew, trolley: this.mul.trolley, hoist: this.mul.hoist },
    }
  }

  // 底座在 y=0，这是近似值
  hookHeight() {
    return this.slewY + this.hookBlock.position.y - this.hookLow
  }

  // 三个动作互不影响
  toggleSlew() {
    this.slewOn = !this.slewOn
    return this.slewOn
  }

  // 设了就关掉自动升降，越界夹紧
  setHoist(m) {
    this.hoistAuto = false
    this.hoistTarget = clamp(m, this.ropeMin, this.ropeMax)
    return this.hoistTarget
  }

  toggleHoistAuto() {
    this.hoistAuto = !this.hoistAuto
    if (this.hoistAuto) this.hoistAutoTime = 0
    return this.hoistAuto
  }

  setTrolley(m) {
    this.trolleyAuto = false
    this.trolleyTarget = clamp(m, this.trolleyMin, this.trolleyMax)
    return this.trolleyTarget
  }

  // 关掉时停在当前幅度
  toggleTrolleyAuto() {
    this.trolleyAuto = !this.trolleyAuto
    if (this.trolleyAuto) {
      this.trolleyAutoTime = 0
    } else {
      this.trolleyTarget = this.trolleyR
    }
    return this.trolleyAuto
  }

  // 只缩放时间，不重置相位，key 是 slew / trolley / hoist
  setSpeed(key, v) {
    if (!(key in this.mul)) return this.mul[key] ?? 1
    this.mul[key] = clamp(v, SPEED_MIN, SPEED_MAX)
    return this.mul[key]
  }

  // 只改目标值，位置交给 update 缓动
  reset() {
    if (!this.available) return
    this.slewOn = false
    this.trolleyAuto = false
    this.trolleyTarget = this.trolleyHome
    this.hoistAuto = false
    this.hoistTarget = this.ropeHome
    this.mul.slew = 1
    this.mul.trolley = 1
    this.mul.hoist = 1
  }

  update(dt) {
    if (!this.available) return

    const dtSlew = dt * this.mul.slew
    const dtTrolley = dt * this.mul.trolley
    const dtHoist = dt * this.mul.hoist

    const vTarget = this.slewOn ? SLEW_VMAX : 0
    const step = (SLEW_VMAX / SLEW_RAMP) * dtSlew
    if (this.slewSpeed < vTarget) this.slewSpeed = Math.min(vTarget, this.slewSpeed + step)
    else if (this.slewSpeed > vTarget) this.slewSpeed = Math.max(vTarget, this.slewSpeed - step)
    this.slewAngle += (this.slewSpeed / DEG) * dtSlew
    this.slew.rotation[SLEW_AXIS] = this.slewAngle

    // 两端各停一下
    if (this.trolleyAuto) {
      this.trolleyAutoTime += dtTrolley
      const period = TROLLEY_PERIOD
      const p = (this.trolleyAutoTime % period) / period
      let k
      if (p < 0.42) k = smooth(p / 0.42)
      else if (p < 0.5) k = 1
      else if (p < 0.92) k = 1 - smooth((p - 0.5) / 0.42)
      else k = 0
      this.trolleyTarget = this.trolleyMin + (this.trolleyMax - this.trolleyMin) * k
    }
    this.trolleyR += (this.trolleyTarget - this.trolleyR) * (1 - Math.exp(-dtTrolley / TROLLEY_TAU))
    if (Math.abs(this.trolleyTarget - this.trolleyR) < 1e-4) this.trolleyR = this.trolleyTarget
    this.trolleyR = clamp(this.trolleyR, this.trolleyMin, this.trolleyMax)

    if (this.hoistAuto) {
      this.hoistAutoTime += dtHoist
      const period = 20.0
      const p = (this.hoistAutoTime % period) / period
      let k
      if (p < 0.42) k = smooth(p / 0.42)
      else if (p < 0.5) k = 1
      else if (p < 0.92) k = 1 - smooth((p - 0.5) / 0.42)
      else k = 0
      this.hoistTarget = this.ropeMin + (this.ropeMax - this.ropeMin) * k
    }
    this.ropeLen += (this.hoistTarget - this.ropeLen) * (1 - Math.exp(-dtHoist / HOIST_TAU))
    if (Math.abs(this.hoistTarget - this.ropeLen) < 1e-4) this.ropeLen = this.hoistTarget

    // 三者写同一个 X，免得脱开
    this.applyPose()
  }

  // 绳靠 scale.z 拉长，钩块顶 = 绳顶 - 绳长
  applyPose() {
    const r = this.trolleyR

    this.trolley.position.x = r
    this.trolley.position.z = 0

    this.rope.position.x = r
    this.rope.position.z = 0
    this.rope.scale.z = this.ropeLen / ROPE_BASE

    this.hookBlock.position.x = r
    this.hookBlock.position.z = 0
    this.hookBlock.position.y = ROPE_TOP_Y - this.ropeLen
  }
}

// 臂尖在 Slew 局部里的 X，定外极限
function jibTipX(root, slew) {
  root.updateMatrixWorld(true)
  const inv = new THREE.Matrix4().copy(slew.matrixWorld).invert()
  const tmp = new THREE.Matrix4()
  const box = new THREE.Box3()
  let has = false
  slew.traverse((o) => {
    if (!o.isMesh || !o.geometry) return
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox()
    const b = o.geometry.boundingBox.clone()
    tmp.multiplyMatrices(inv, o.matrixWorld)
    b.applyMatrix4(tmp)
    box.union(b)
    has = true
  })
  return has ? box.max.x : 38
}

// 钩底相对块顶的 y
function hookLowLocal(group) {
  group.updateMatrixWorld(true)
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert()
  const box = new THREE.Box3()
  let has = false
  group.traverse((o) => {
    if (!o.isMesh || !o.geometry) return
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox()
    const b = o.geometry.boundingBox.clone()
    const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)
    b.applyMatrix4(m)
    box.union(b)
    has = true
  })
  return has ? Math.abs(box.min.y) : 1.755
}
