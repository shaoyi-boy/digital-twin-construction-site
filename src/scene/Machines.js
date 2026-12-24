// 关节约定：回转平台绕 Y，动臂/斗杆/铲斗绕 Z，车厢绕 Z 翻起，滚筒绕局部 Z
// 姿态烘在顶点里，静止角是 0，直接改 rotation 就行

const CYCLE_EXCAVATOR = 20
const CYCLE_TRUCK = 14

// 额定转速 rad/s
const MIXER_SPIN = 1.1

// 实拍看原始方向是反的，所以取 -1
const MIXER_DIR = -1

// 绕额定值低频起伏，大概 20s 一个来回
const MIXER_CREEP_GAIN = 0.22
const MIXER_CREEP_FREQ = 0.32

const SPEED_MIN = 0.2
const SPEED_MAX = 3.0

const clampSpeed = (v) => Math.min(SPEED_MAX, Math.max(SPEED_MIN, v))

// t 是归一化时间
const EXC_KEYS = [
  { t: 0.00, yaw: 0.0, boom: 0.00, stick: 0.00, bucket: 0.00 },
  { t: 0.14, yaw: 0.0, boom: -0.06, stick: 0.16, bucket: 0.55 },
  { t: 0.30, yaw: 0.0, boom: 0.34, stick: -0.30, bucket: 0.55 },
  { t: 0.44, yaw: -1.45, boom: 0.36, stick: -0.32, bucket: 0.55 },
  { t: 0.56, yaw: -1.45, boom: 0.36, stick: -0.32, bucket: -0.80 },
  { t: 0.70, yaw: -1.45, boom: 0.28, stick: -0.18, bucket: 0.10 },
  { t: 0.86, yaw: -0.50, boom: 0.10, stick: -0.04, bucket: 0.00 },
  { t: 1.00, yaw: 0.0, boom: 0.00, stick: 0.00, bucket: 0.00 },
]

// bed 是举升角，dirt 是斗里剩下的土
const TRUCK_KEYS = [
  { t: 0.00, bed: 0.00, dirt: 1.00 },
  { t: 0.30, bed: 0.00, dirt: 1.00 },
  { t: 0.44, bed: 0.95, dirt: 1.00 },
  { t: 0.56, bed: 0.95, dirt: 0.10 },
  { t: 0.78, bed: 0.18, dirt: 0.10 },
  { t: 0.88, bed: 0.00, dirt: 1.00 },
  { t: 1.00, bed: 0.00, dirt: 1.00 },
]

const lerp = (a, b, k) => a + (b - a) * k

function sample(keys, p, fields) {
  const out = {}
  for (let i = 0; i < keys.length - 1; i += 1) {
    const a = keys[i]
    const b = keys[i + 1]
    if (p >= a.t && p <= b.t) {
      const k = b.t === a.t ? 0 : (p - a.t) / (b.t - a.t)
      const e = k * k * (3 - 2 * k)
      for (const f of fields) out[f] = lerp(a[f], b[f], e)
      return out
    }
  }
  const last = keys[keys.length - 1]
  for (const f of fields) out[f] = last[f]
  return out
}

function collectParts(root) {
  const parts = {}
  root.traverse((child) => {
    if (child.name) parts[child.name] = child
  })
  return parts
}

export class Machines {
  constructor(machines) {
    this.rigs = []

    for (const obj of machines) {
      const kind = obj.userData?.interactive
      const rig =
        kind === 'excavator' ? buildExcavatorRig(obj)
          : kind === 'truck' ? buildTruckRig(obj)
            : kind === 'mixer' ? buildMixerRig(obj)
              : null
      if (!rig) continue
      this.rigs.push({
        key: `${kind}:${obj.name}`,
        kind,
        label: obj.userData?.label || obj.name,
        short: shortLabel(obj.userData?.label || obj.name),
        rig,
        cycle: kind === 'truck' ? CYCLE_TRUCK : CYCLE_EXCAVATOR,
        time: 0,
        angle: 0, // 带方向
        mixerPhase: Math.random() * Math.PI * 2, // 每台错开
        mixerTime: 0,
        mixerSpeed: 0, // 瞬时转速，带方向
        running: true,
        speed: 1, // 只缩放时间
      })
    }

    // 相位错开，别几台一起抬手
    this.rigs.forEach((r, i) => {
      r.time = (i * 0.37) % 1
    })

    this.apply()
  }

  get available() {
    return this.rigs.length > 0
  }

  get list() {
    return this.rigs.map((r) => ({
      key: r.key,
      kind: r.kind,
      label: r.label,
      short: r.short,
      running: r.running,
      speed: r.speed,
      // 只有搅拌车有
      drumAngle: r.kind === 'mixer' ? r.angle : undefined,
      mixerSpeed: r.kind === 'mixer' ? r.mixerSpeed : undefined,
    }))
  }

  get runningCount() {
    return this.rigs.filter((r) => r.running).length
  }

  toggle(key) {
    const rig = this.rigs.find((r) => r.key === key)
    if (!rig) return
    rig.running = !rig.running
    this.apply()
    return rig.running
  }

  // 只缩放时间，不重置相位
  setSpeed(key, v) {
    const rig = this.rigs.find((r) => r.key === key)
    if (!rig) return
    rig.speed = clampSpeed(v)
    return rig.speed
  }

  startAll() {
    for (const r of this.rigs) r.running = true
    this.apply()
  }

  // 停在当前姿态
  stopAll() {
    for (const r of this.rigs) r.running = false
    this.apply()
  }

  update(dt) {
    let dirty = false
    for (const r of this.rigs) {
      if (!r.running) continue
      const d = dt * r.speed
      if (r.kind === 'mixer') {
        // 反向转，再叠个慢周期调速
        r.mixerTime += d
        const mod = 1 + MIXER_CREEP_GAIN * Math.sin(r.mixerTime * MIXER_CREEP_FREQ + r.mixerPhase)
        r.mixerSpeed = MIXER_SPIN * MIXER_DIR * mod
        r.angle += d * r.mixerSpeed
      } else {
        r.time = (r.time + d / r.cycle) % 1
      }
      dirty = true
    }
    if (dirty) this.apply()
  }

  apply() {
    for (const r of this.rigs) {
      if (r.kind === 'excavator') applyExcavator(r.rig, r.time)
      else if (r.kind === 'truck') applyTruck(r.rig, r.time)
      else if (r.kind === 'mixer') applyMixer(r.rig, r.angle)
    }
  }

  // 全部定格在某个 t
  poseAt(t) {
    const p = ((t % 1) + 1) % 1
    for (const r of this.rigs) r.time = p
    this.apply()
  }
}

// 去掉括号备注，挖掘机变挖机
function shortLabel(label) {
  return label
    .replace(/（[^）]*）/g, '')
    .replace(/^挖掘机/, '挖机')
    .replace(/^自卸翻斗车/, '翻斗车')
    .replace(/^水泥搅拌车/, '搅拌车')
}

function applyExcavator(rig, t) {
  const s = sample(EXC_KEYS, t, ['yaw', 'boom', 'stick', 'bucket'])
  rig.house.rotation.y = s.yaw
  rig.boom.rotation.z = s.boom
  rig.stick.rotation.z = s.stick
  rig.bucket.rotation.z = s.bucket
}

function applyTruck(rig, t) {
  const s = sample(TRUCK_KEYS, t, ['bed', 'dirt'])
  rig.bed.rotation.z = s.bed
  if (rig.dirt) rig.dirt.scale.y = Math.max(0.02, s.dirt)
}

// 轴向是 buildMixerRig 里量出来的
function applyMixer(rig, angle) {
  rig.drum.rotation[rig.axis] = angle
}

function buildExcavatorRig(root) {
  const p = collectParts(root)
  // 两套命名：自建模型 Excavator_*，替换进来的工程车套件 House/Boom/Arm/Bucket
  const house = p.Excavator_House || p.House
  const boom = p.Excavator_Boom || p.Boom
  const stick = p.Excavator_Stick || p.Arm
  const bucket = p.Excavator_Bucket || p.Bucket
  if (!house || !boom || !stick || !bucket) {
    console.warn('[Machines] 挖掘机关节节点缺失', Object.keys(p))
    return null
  }
  return { root, house, boom, stick, bucket }
}

function buildTruckRig(root) {
  const p = collectParts(root)
  // 两套命名：自建模型 DumpTruck_Bed，替换进来的工程车套件 DumpBed
  const bed = p.DumpTruck_Bed || p.DumpBed
  if (!bed) {
    console.warn('[Machines] 翻斗车车厢节点缺失', Object.keys(p))
    return null
  }
  return { root, bed, dirt: p.DumpTruck_Dirt || null }
}

function buildMixerRig(root) {
  const p = collectParts(root)
  // 两套命名：自建模型 Mixer_Drum，替换进来的工程车套件 Drum
  const drum = p.Mixer_Drum || p.Drum
  if (!drum) {
    console.warn('[Machines] 搅拌车滚筒节点缺失', Object.keys(p))
    return null
  }
  return { root, drum, axis: drumSpinAxis(drum) }
}

// 取几何最长边当轴，两套模型朝向不同，别写死
const AXIS_NAMES = ['x', 'y', 'z']

function drumSpinAxis(drum) {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  drum.traverse((child) => {
    if (!child.isMesh || !child.geometry) return
    child.geometry.computeBoundingBox()
    const b = child.geometry.boundingBox
    const mins = [b.min.x, b.min.y, b.min.z]
    const maxs = [b.max.x, b.max.y, b.max.z]
    for (let i = 0; i < 3; i += 1) {
      if (mins[i] < lo[i]) lo[i] = mins[i]
      if (maxs[i] > hi[i]) hi[i] = maxs[i]
    }
  })
  let best = 0
  for (let i = 1; i < 3; i += 1) {
    if (hi[i] - lo[i] > hi[best] - lo[best]) best = i
  }
  return AXIS_NAMES[best]
}
