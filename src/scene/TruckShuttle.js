// 自卸翻斗车 2 号往返路线：停车位 → 场内倒车调头 → 南大门 → 绕环路一圈 → 回大门 → 倒回停车位。
// 路径由直线和圆弧拼出来，按重型卡车的加速、制动和转弯限速行驶；
// 出入大门时触发大门车辆感应；在路上会跟车、减速让行，到路口按先到先过原则停车等待。

const ACCEL = 1.25 // m/s^2
const BRAKE = 2.4 // m/s^2
const FOLLOW_BRAKE = 3.0 // 跟车/让行时的舒适减速度
const WHEEL_RADIUS = 0.55
const PARK_WAIT = 6 // 回到车位后停多久再出发
const START_WAIT = 2.5
const GEAR_PAUSE = 0.9 // 倒车停稳后换前进挡的停顿
const SENSOR_HOLD = 1.0 // 车尾离开闸口后再延时收杆
const GATE_READY_DEG = 80
const CORNER_ACQUIRE = 16 // 离路口多远开始申请路口占用
const CORNER_HOLD_BACK = 10 // 拿不到路口时停在路口中心前多少米
const CORNER_RELEASE = 12 // 通过路口中心多远后释放占用
const TRUCK_HALF_LEN = 4.7
const TRUCK_HALF_WIDTH = 1.58

// 大门中心坐标（跟着 site_gate.glb 的位置走）
const GATE_X = -39
const GATE_Z = 55

function rot(vx, vz, a) {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [vx * c - vz * s, vx * s + vz * c]
}

function buildRoute() {
  const segs = []
  let s = 0
  let x = -22
  let z = 46
  // 车头朝向：模型局部 +X 是车头，初始停在车位里朝南（+Z）
  let hx = 0
  let hz = 1

  const addLine = (len, maxSpeed, opts = {}) => {
    const sign = opts.reverse ? -1 : 1
    segs.push({
      type: 'line',
      s0: s,
      len,
      x0: x,
      z0: z,
      hx,
      hz,
      sign,
      maxSpeed,
      reverse: !!opts.reverse,
    })
    x += hx * sign * len
    z += hz * sign * len
    s += len
  }

  // dir = +1 右转，-1 左转；车头朝向按右手系在 XZ 平面旋转
  const addArc = (R, angle, dir, maxSpeed) => {
    const rx = -hz
    const rz = hx
    const lx = hz
    const lz = -hx
    const sideX = dir > 0 ? rx : lx
    const sideZ = dir > 0 ? rz : lz
    const cx = x + sideX * R
    const cz = z + sideZ * R
    const u0x = x - cx
    const u0z = z - cz
    const theta = dir > 0 ? angle : -angle
    segs.push({
      type: 'arc',
      s0: s,
      len: R * Math.abs(angle),
      cx,
      cz,
      u0x,
      u0z,
      hx0: hx,
      hz0: hz,
      theta,
      maxSpeed,
      reverse: false,
    })
    const [ux, uz] = rot(u0x, u0z, theta)
    const [nhx, nhz] = rot(hx, hz, theta)
    x = cx + ux
    z = cz + uz
    hx = nhx
    hz = nhz
    s += R * Math.abs(angle)
  }

  // —— 从车位出发 ——
  // 车位前后空间紧，先倒车退到院内空处，再向右打方向去大门
  addLine(8, 2.2, { reverse: true })
  const sReverseEnd = s
  addArc(6, Math.PI / 2, 1, 2.6)
  addLine(5, 4.0)
  // 左转对准大门：正常到这里大门已经感应打开了，没开就在这停住等
  const sHoldOut = s
  addArc(6, Math.PI / 2, -1, 2.6)
  addLine(5.95, 3.0)
  const sGateOutArc = s
  // 先直着穿过大门，车身出去后再打满方向右转上南环路（走西行车道）
  addArc(5, Math.PI / 2, 1, 3.0)
  addLine(12.65, 7.0)
  // 绕南环路一圈：西南角右转北上 → 西北角右转东行 → 东北角右转南下 → 东南角右转西行
  addArc(7, Math.PI / 2, 1, 4.2)
  addLine(107.9, 9.0)
  addArc(7, Math.PI / 2, 1, 4.4)
  addLine(113.3, 9.0)
  addArc(7, Math.PI / 2, 1, 4.4)
  addLine(107.9, 9.0)
  addArc(7, Math.PI / 2, 1, 4.2)
  addLine(90.65, 8.5)
  // —— 从南环路右转进大门 ——
  // 大门没开到位就在转弯前的路口等待
  const sHoldIn = s
  const sGateInArc = s
  addArc(5, Math.PI / 2, 1, 3.0)
  addLine(13.95, 3.0)
  // 进院后右转绕过大门北侧，再右转对准车位，正向停回原位
  addArc(6, Math.PI / 2, 1, 2.6)
  addLine(5, 4.0)
  addArc(6, Math.PI / 2, 1, 2.6)
  addLine(4, 2.6)

  const total = s

  const sample = (dist) => {
    const d = ((dist % total) + total) % total
    let lo = 0
    let hi = segs.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (d < segs[mid].s0 + segs[mid].len) hi = mid
      else lo = mid + 1
    }
    const seg = segs[lo]
    const t = seg.len > 0 ? Math.min(1, Math.max(0, (d - seg.s0) / seg.len)) : 0

    if (seg.type === 'line') {
      const dd = t * seg.len * seg.sign
      return {
        x: seg.x0 + seg.hx * dd,
        z: seg.z0 + seg.hz * dd,
        hx: seg.hx,
        hz: seg.hz,
        reverse: seg.reverse,
        maxSpeed: seg.maxSpeed,
      }
    }

    const ang = seg.theta * t
    const [ux, uz] = rot(seg.u0x, seg.u0z, ang)
    const [fhx, fhz] = rot(seg.hx0, seg.hz0, ang)
    return {
      x: seg.cx + ux,
      z: seg.cz + uz,
      hx: fhx,
      hz: fhz,
      reverse: seg.reverse,
      maxSpeed: seg.maxSpeed,
    }
  }

  // 找出路线上下行/上行两次穿过大门中心时的里程
  const findCross = (from, to) => {
    let bestS = from
    let best = Infinity
    for (let d = from; d <= to; d += 0.05) {
      const p = sample(d)
      const dd = Math.hypot(p.x - GATE_X, p.z - GATE_Z)
      if (dd < best) {
        best = dd
        bestS = d
      }
    }
    return bestS
  }
  const sCrossOut = findCross(sGateOutArc - 6, sGateOutArc + 5 * (Math.PI / 2) + 2)
  const sCrossIn = findCross(sGateInArc, sGateInArc + 5 * (Math.PI / 2) + 2)

  return {
    total,
    sample,
    sReverseEnd,
    sHoldOut,
    sHoldIn,
    // 感应区：来车提前抬杆，车尾完全通过后延时落杆
    gateZones: {
      outStart: sCrossOut - 26,
      outEnd: sCrossOut + 13,
      inStart: sCrossIn - 28,
      inEnd: sCrossIn + 12,
    },
    end: { x, z, hx, hz },
  }
}

export class TruckShuttle {
  constructor(truck, { gate, city } = {}) {
    this.truck = truck
    this.gate = gate
    this.city = city
    this.available = false
    this.warning = ''

    if (!truck) {
      this.warning = '场景中没有自卸翻斗车 2 号'
      return
    }

    this.route = buildRoute()
    this.total = this.route.total
    this.baseY = truck.position.y
    this.s = 0
    this.v = 0
    this.spin = 0
    this.reversePaused = false
    this.pauseLeft = 0
    this.sensorOn = false
    this._sensorHold = 0
    // 默认停着不动，等控制面板点了运行才出发
    this.running = false
    this.speedScale = 1
    this.phase = '已暂停'
    this.heldCorner = null
    this.yielding = false

    // 收集车轮节点，行驶时按车速滚动（真实半径换算角速度）
    this.wheels = []
    truck.traverse((o) => {
      if (o.name && o.name.startsWith('Wheel_')) {
        this.wheels.push({ node: o, baseZ: o.rotation.z })
      }
    })

    // 漫游碰撞是按初始化位置静态生成的，这辆车会开走，别在原地留下隐形箱子
    truck.userData.noCollider = true

    // 环路四个转角，提前算出它们在路线上的里程，用来和其他车辆协调路口通行
    const ring = Math.abs(city?.ringCorners?.[0]?.[0] ?? 62.3)
    const corners = city?.ringCorners ?? [
      [-ring, -ring],
      [-ring, ring],
      [ring, ring],
      [ring, -ring],
    ]
    this.corners = corners
      .map(([x, z]) => ({ x, z, s: this.nearestRouteS(x, z) }))
      .filter((c) => c.s !== null)
      .sort((a, b) => a.s - b.s)

    if (city) city.truckShuttle = this

    this.applyPose()
    this.available = true
  }

  nearestRouteS(x, z) {
    let best = Infinity
    let bestS = null
    for (let d = 0; d < this.total; d += 0.5) {
      const p = this.route.sample(d)
      const dist = Math.hypot(p.x - x, p.z - z)
      if (dist < best) {
        best = dist
        bestS = d
      }
    }
    return best < 6.5 ? bestS : null
  }

  // 回到初始停车状态，重新开始往返
  reset() {
    if (!this.available) return
    this.releaseCornerLock()
    this.s = 0
    this.v = 0
    this.spin = 0
    this.reversePaused = false
    this.pauseLeft = 0
    this._sensorHold = 0
    // 恢复默认后也回到静止待命
    this.running = false
    this.speedScale = 1
    this.phase = '已暂停'
    this.yielding = false
    if (this.sensorOn) {
      this.sensorOn = false
      this.gate?.setSensor?.(false)
    }
    for (const w of this.wheels) w.node.rotation.z = w.baseZ
    this.applyPose()
  }

  toggle() {
    this.running = !this.running
    if (this.running && this.pauseLeft > 0) {
      // 保持原有起步等待
    }
    return this.running
  }

  setSpeed(v) {
    this.speedScale = Math.min(3, Math.max(0.2, Number(v) || 1))
    return this.speedScale
  }

  get state() {
    const kmh = Math.round(Math.abs(this.v) * 3.6)
    return {
      available: this.available,
      running: this.running,
      speedScale: this.speedScale,
      v: this.v,
      sensor: this.sensorOn,
      text: `${this.phase} · ${kmh} km/h${this.sensorOn ? ' · 大门感应' : ''}`,
    }
  }

  describePhase() {
    if (!this.running) return this.v > 0.05 ? '减速暂停中' : '已暂停'
    if (this.yielding) return '减速让行'
    const s = this.s
    if (s < this.route.sReverseEnd) return '倒车出位'
    if (s < this.route.sHoldOut) return '场内调头'
    if (s < this.route.gateZones.outEnd) return '驶出大门'
    if (s < this.route.gateZones.inStart) return '环路行驶'
    if (s < this.route.gateZones.inEnd) return '驶回大门'
    return '场内回位'
  }

  update(dt) {
    if (!this.available) return
    const realDt = Math.min(Math.max(dt, 0), 0.05)
    this.updateSensor(realDt)

    // 默认/暂停且已经完全停稳：原地待命，不申请路口
    if (!this.running && this.v <= 0 && this.pauseLeft <= 0) {
      this.v = 0
      this.phase = '已暂停'
      this.releaseCornerLock()
      this.applyPose()
      return
    }

    if (this.pauseLeft > 0) {
      this.pauseLeft -= realDt * this.speedScale
      this.v = 0
      this.phase = !this.running
        ? '已暂停'
        : this.s === 0
          ? '停车位待发'
          : Math.abs(this.s - this.route.sReverseEnd) < 0.1
            ? '换挡停顿'
            : '停靠待发'
      this.applyPose()
      return
    }

    const dtStep = realDt * this.speedScale
    const s = this.s
    const traffic = this.trafficLimit()
    let target = this.speedLimitAt(s)

    // 提前看前方限速段（转弯、进出大门），提前松油门 / 踩刹车
    for (let d = 2; d <= 40; d += 2) {
      const lim = this.speedLimitAt(s + d)
      const allowed = Math.sqrt(lim * lim + 2 * BRAKE * d)
      if (allowed < target) target = allowed
    }

    // 前方货车/轿车挡路：跟车减速，必要时停车等待
    if (traffic.limit < target) target = traffic.limit

    // 倒车结束点要停稳换前进挡
    if (!this.reversePaused) {
      const dist = this.route.sReverseEnd - s
      if (dist >= 0) target = Math.min(target, Math.sqrt(2 * BRAKE * dist))
    }

    // 终点停车入位
    const distEnd = this.total - s
    target = Math.min(target, Math.sqrt(2 * BRAKE * Math.max(0, distEnd)))

    // 大门还没开到位时，在等待点前减速停下
    const ready = this.gateReady()
    if (!ready) {
      for (const hold of [this.route.sHoldOut, this.route.sHoldIn]) {
        if (s <= hold + 0.05) {
          target = Math.min(target, Math.sqrt(2 * BRAKE * Math.max(0, hold - s)))
        }
      }
    }

    // —— 环路转角路口避让：先申请占用，拿不到就在停止线前等 ——
    let corner = null
    for (const c of this.corners) {
      if (c.s > s - 4) {
        corner = c
        break
      }
    }
    // 走远了就释放已占用的路口
    if (this.heldCorner && s > this.heldCorner.s + CORNER_RELEASE) {
      this.releaseCornerLock()
    }
    let cornerWait = false
    let cornerHoldS = 0
    if (corner) {
      const distToCorner = corner.s - s
      if (this.heldCorner !== corner && distToCorner <= CORNER_ACQUIRE && distToCorner > -2) {
        // 同车道前面有车时先让它过，别抢在它前面锁路口
        const carInFront = traffic.nearDist < distToCorner - 1
        if (!carInFront && this.city?.tryReserveIntersection?.(corner.x, corner.z, 'truck-shuttle')) {
          this.heldCorner = corner
        }
      }
      if (this.heldCorner !== corner && distToCorner > -2 && distToCorner < CORNER_ACQUIRE) {
        cornerWait = true
        cornerHoldS = corner.s - CORNER_HOLD_BACK
        if (s <= cornerHoldS + 0.05) {
          target = Math.min(target, Math.sqrt(2 * BRAKE * Math.max(0, cornerHoldS - s)))
        }
      }
    }

    // 控制面板点了暂停：按正常制动力减速停住，不会硬切
    if (!this.running) target = 0

    if (this.v < target) this.v = Math.min(target, this.v + ACCEL * dtStep)
    else this.v = Math.max(target, this.v - BRAKE * dtStep)
    if (this.v < 0.015 && target <= 0.02) this.v = 0
    this.yielding = traffic.following && traffic.limit < this.speedLimitAt(s) - 0.05

    // 等门：停在等待点，门开到位再走
    if (!ready) {
      for (const hold of [this.route.sHoldOut, this.route.sHoldIn]) {
        if (s <= hold + 0.05 && s >= hold - 0.08) {
          this.s = hold
          this.v = 0
          this.phase = '门口等待开门'
          this.applyPose()
          return
        }
      }
    }

    // 等路口：停在停止线前，路口空出来再走
    if (cornerWait && s <= cornerHoldS + 0.05 && s >= cornerHoldS - 0.1) {
      this.s = cornerHoldS
      this.v = 0
      this.phase = '路口等待汽车'
      this.applyPose()
      return
    }

    this.s += this.v * dtStep

    // 倒车结束：停稳、挂前进挡、再起步
    if (!this.reversePaused && this.s >= this.route.sReverseEnd - 0.06) {
      this.s = this.route.sReverseEnd
      this.v = 0
      this.reversePaused = true
      this.pauseLeft = GEAR_PAUSE
      this.phase = '换挡停顿'
      this.applyPose()
      return
    }

    // 回到车位：停稳后等一会再开始下一趟
    if (this.s >= this.total - 0.06) {
      this.s = 0
      this.v = 0
      this.reversePaused = false
      this.pauseLeft = PARK_WAIT
      this.phase = '停车位待发'
      this.applyPose()
      return
    }

    this.s = Math.min(this.s, this.total)

    // 车轮按行驶速度滚动，倒车时反转
    const p = this.applyPose()
    const spinSign = p.reverse ? 1 : -1
    this.spin = (this.spin + spinSign * (this.v / WHEEL_RADIUS) * dtStep) % (Math.PI * 2)
    for (const w of this.wheels) w.node.rotation.z = w.baseZ + this.spin
    this.phase = this.describePhase()
  }

  updateSensor(dt) {
    const z = this.route.gateZones
    const active =
      (this.s >= z.outStart && this.s <= z.outEnd) ||
      (this.s >= z.inStart && this.s <= z.inEnd)

    if (active) {
      this._sensorHold = SENSOR_HOLD
      if (!this.sensorOn) {
        this.sensorOn = true
        this.gate?.setSensor?.(true)
      }
    } else if (this.sensorOn) {
      this._sensorHold -= dt
      if (this._sensorHold <= 0) {
        this.sensorOn = false
        this.gate?.setSensor?.(false)
      }
    }
  }

  gateReady() {
    if (!this.gate || !this.gate.available) return true
    return this.gate.state.deg >= GATE_READY_DEG
  }

  releaseCornerLock() {
    if (this.heldCorner && this.city?.releaseIntersection) {
      this.city.releaseIntersection(this.heldCorner.x, this.heldCorner.z, 'truck-shuttle')
    }
    this.heldCorner = null
  }

  speedLimitAt(s) {
    return this.route.sample(s).maxSpeed
  }

  // 给城市小车看的卡车状态（位置、速度、外轮廓尺寸）
  getObstacleState() {
    if (!this.available) return null
    const p = this.route.sample(this.s)
    const sign = p.reverse ? -1 : 1
    return {
      isTruck: true,
      x: this.truck.position.x,
      z: this.truck.position.z,
      vx: p.hx * sign * this.v,
      vz: p.hz * sign * this.v,
      halfLen: TRUCK_HALF_LEN,
      halfWidth: TRUCK_HALF_WIDTH,
    }
  }

  // 看前方路线上有没有城市里的车，返回限速和最近车距
  trafficLimit() {
    const result = { limit: Infinity, following: false, nearDist: Infinity }
    const city = this.city
    if (!city || !city.cars || !city.cars.length) return result

    const s = this.s
    const lookahead = 28
    const tx = this.truck.position.x
    const tz = this.truck.position.z
    const f = this.route.sample(s)

    for (const car of city.cars) {
      if (car._px === undefined) continue
      const dx0 = car._px - tx
      const dz0 = car._pz - tz
      if (dx0 * dx0 + dz0 * dz0 > 36 * 36) continue
      // 只关注在卡车前方一侧的车
      if (dx0 * f.hx + dz0 * f.hz < 0.2) continue

      let bestSq = Infinity
      let bestD = 0
      let tanX = 0
      let tanZ = 0
      for (let d = 1; d <= lookahead; d += 1.5) {
        const p = this.route.sample(s + d)
        const dx = car._px - p.x
        const dz = car._pz - p.z
        const sq = dx * dx + dz * dz
        if (sq < bestSq) {
          bestSq = sq
          bestD = d
          tanX = p.hx
          tanZ = p.hz
        }
      }
      // 离卡车行驶路径横向太远就不是同一条车道上的车
      if (bestSq > 2.8 * 2.8) continue

      const leaderV = Math.max(0, (car._vx || 0) * tanX + (car._vz || 0) * tanZ)
      const gap = bestD - (TRUCK_HALF_LEN + 2.3 + 2.2)
      const allow = Math.sqrt(leaderV * leaderV + 2 * FOLLOW_BRAKE * Math.max(0, gap))
      if (bestD < result.nearDist) result.nearDist = bestD
      if (allow < result.limit) result.limit = allow
      if (gap < 1.2) result.following = true
      if (allow < this.speedLimitAt(s) - 0.1) result.following = true
    }
    return result
  }

  applyPose() {
    const p = this.route.sample(this.s)
    this.truck.position.set(p.x, this.baseY, p.z)
    // 车头局部 +X 对准行进朝向
    this.truck.rotation.set(0, Math.atan2(-p.hz, p.hx), 0)
    return p
  }
}
