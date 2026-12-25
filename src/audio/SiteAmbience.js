// 工地施工环境音效：按场景里真实存在的声源实时合成，与机械动画、风险和应急广播联动。
// 声源依据（与 layout.js / zones.js 的布置一致）：
// · 土方区 3 台挖掘机：柴油机怠速/负载、液压泵、挖土刮擦、回转金属声、铲斗卸土
// · 自卸翻斗车 1 号：柴油机、举升/落斗液压、卸土、尾门与车斗撞击
// · 基坑 2 台水泥搅拌车：柴油机、滚筒低速搅拌与湿料晃动
// · 塔吊：回转电机、起升/变幅卷扬（只在回转/升降/变幅动作时出声）
// · 材料堆场 / 钢筋加工区：间歇切割、模板锤击
// · 主体结构楼层内：模板与钢筋锤击
// · 2 号翻斗车：行驶发动机、胎噪、倒车提示音、驻车放气
// · 全场底噪：微风与远处施工低鸣
// 声音按相机距离做衰减和空气低通、按方位做声像；失火/断电/疏散时现场停工收声，
// 警报或语音播报时自动压低，避免盖过应急广播。

import * as THREE from 'three'

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

// 机械循环相位从 prev 走到 cur 是否越过阈值 th（处理 1 → 0 的回绕）
function crossedPhase(prev, cur, th) {
  if (cur >= prev) return prev < th && cur >= th
  return prev < th || cur >= th
}

function worldPositionOf(obj) {
  if (!obj) return null
  try {
    obj.updateWorldMatrix(true, false)
    return obj.getWorldPosition(new THREE.Vector3())
  } catch {
    return null
  }
}

export class SiteAmbience {
  constructor({ viewer, machines, crane, truck2, risks, broadcast } = {}) {
    this.viewer = viewer
    this.machines = machines
    this.crane = crane
    this.truck2 = truck2
    this.risks = risks
    this.broadcast = broadcast

    this.enabled = true
    this.ctx = null
    this.master = null
    this.activityBus = null
    this.bedBus = null
    this.analyser = null
    this._noiseBuf = null
    this._levelBuf = null

    this.emitters = []
    this.excavators = []
    this.dumpTruck = null
    this.mixers = []
    this.craneLayer = null
    this.yardLayer = null
    this.structureLayer = null
    this.truck2Layer = null

    this._activity = 1
    this._duck = 1
    this._emergency = false
    this._time = 0
    this._spatialAcc = 0
    this._camPos = new THREE.Vector3()
    this._right = new THREE.Vector3()

    this.eventCount = 0
    this.beeps = 0
    this.lastEvent = ''
    this.lastEventAt = 0

    this.excRigs = machines?.rigs?.filter((r) => r.kind === 'excavator') || []
    this.mixerRigs = machines?.rigs?.filter((r) => r.kind === 'mixer') || []
    this.truckRig = machines?.rigs?.find((r) => r.kind === 'truck') || null
  }

  get state() {
    return {
      created: !!this.ctx,
      ctxState: this.ctx?.state || 'none',
      enabled: this.enabled,
      emergency: this._emergency,
      activity: Number(this._activity.toFixed(3)),
      duck: Number(this._duck.toFixed(3)),
      master: this.master ? Number(this.master.gain.value.toFixed(3)) : 0,
      level: Number(this.getLevel().toFixed(5)),
      events: this.eventCount,
      beeps: this.beeps,
      lastEvent: this.lastEvent,
      layers: {
        excavators: this.excavators.length,
        dumpTruck: !!this.dumpTruck,
        mixers: this.mixers.length,
        crane: !!this.craneLayer,
        yard: !!this.yardLayer,
        structure: !!this.structureLayer,
        truck2: !!this.truck2Layer,
      },
      emitterGains: Object.fromEntries(this.emitters.map((e) => [e.name, Number(e.gain.toFixed(3))])),
    }
  }

  /* ---------- 初始化 / 开关（必须在用户点击之后调用，浏览器才让出声） ---------- */
  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {})
      if (this.enabled) this._applyMaster(0.08)
      return true
    }
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return false
    try {
      this.ctx = new AC()
      this._build()
      if (this.enabled) {
        try { this.ctx.resume() } catch {}
        this._applyMaster(0.08)
      }
      return true
    } catch (err) {
      console.warn('[工地音效] 初始化失败：' + (err?.message || err))
      this.ctx = null
      return false
    }
  }

  setEnabled(on) {
    this.enabled = !!on
    if (this.enabled) this.ensure()
    this._applyMaster(0.08)
  }

  toggle() {
    this.setEnabled(!this.enabled)
    return this.enabled
  }

  _applyMaster(tc = 0.08) {
    if (!this.ctx || !this.master) return
    const target = this.enabled ? 0.9 * this._duck : 0
    this.master.gain.setTargetAtTime(target, this.ctx.currentTime, Math.max(0.01, tc))
  }

  /* ---------- 音频图搭建 ---------- */
  _build() {
    const ctx = this.ctx
    this.master = ctx.createGain()
    this.master.gain.value = 0
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -18
    comp.knee.value = 14
    comp.ratio.value = 4
    comp.attack.value = 0.008
    comp.release.value = 0.25
    // 分析节点只用于读取总输出电平，方便确认音效确实在响
    this.analyser = ctx.createAnalyser()
    this.analyser.fftSize = 2048
    this.master.connect(comp)
    comp.connect(this.analyser)
    this.analyser.connect(ctx.destination)

    this.activityBus = ctx.createGain()
    this.activityBus.gain.value = 1
    this.activityBus.connect(this.master)
    this.bedBus = ctx.createGain()
    this.bedBus.gain.value = 0.9
    this.bedBus.connect(this.master)

    this._buildBed()
    this._buildEquipment()
    this._updateSpatial(0, true)
    this._applyMaster(0.05)
  }

  _noiseBuffer() {
    if (this._noiseBuf) return this._noiseBuf
    const ctx = this.ctx
    const len = Math.floor(ctx.sampleRate * 2.4)
    const buf = ctx.createBuffer(1, len, ctx.sampleRate)
    const data = buf.getChannelData(0)
    // 粉红噪声近似：比白噪声更接近风声、砂石和机械低频
    let b0 = 0
    let b1 = 0
    let b2 = 0
    for (let i = 0; i < len; i += 1) {
      const white = Math.random() * 2 - 1
      b0 = 0.99765 * b0 + white * 0.099046
      b1 = 0.963 * b1 + white * 0.2965164
      b2 = 0.57 * b2 + white * 1.0526913
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.22
    }
    this._noiseBuf = buf
    return buf
  }

  _loopNoise(dest, { type = 'lowpass', freq = 400, Q = 0.7, gain = 0.03, rate = 1 }) {
    const ctx = this.ctx
    const src = ctx.createBufferSource()
    src.buffer = this._noiseBuffer()
    src.loop = true
    src.playbackRate.value = rate
    const filter = ctx.createBiquadFilter()
    filter.type = type
    filter.frequency.value = freq
    filter.Q.value = Q
    const g = ctx.createGain()
    g.gain.value = gain
    src.connect(filter)
    filter.connect(g)
    g.connect(dest)
    src.start(0, Math.random() * 1.8)
    return { src, filter, gain: g }
  }

  // 全场底噪：微风 + 远处施工低鸣
  _buildBed() {
    const ctx = this.ctx
    const wind = this._loopNoise(this.bedBus, { type: 'lowpass', freq: 380, Q: 0.5, gain: 0.045 })
    const lfo = ctx.createOscillator()
    lfo.frequency.value = 0.06
    const lfoGain = ctx.createGain()
    lfoGain.gain.value = 0.018
    lfo.connect(lfoGain)
    lfoGain.connect(wind.gain.gain)
    lfo.start()
    this._loopNoise(this.bedBus, { type: 'lowpass', freq: 110, Q: 0.6, gain: 0.055 })
  }

  // 每个声源一条空间链路：输入 → 空气低通 → 距离增益 → 声像 → 施工总总线
  _addEmitter({ name, x, y = 0, z, ref = 18, maxGain = 1, airNear = 8500, airFar = 1400 }) {
    const ctx = this.ctx
    const input = ctx.createGain()
    input.gain.value = 1
    const air = ctx.createBiquadFilter()
    air.type = 'lowpass'
    air.frequency.value = airNear
    air.Q.value = 0.6
    const spatial = ctx.createGain()
    spatial.gain.value = 0
    const panner = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null
    input.connect(air)
    if (panner) {
      air.connect(panner)
      panner.connect(spatial)
    } else {
      air.connect(spatial)
    }
    spatial.connect(this.activityBus)
    const emitter = {
      name,
      input,
      air,
      spatial,
      panner,
      ref,
      maxGain,
      airNear,
      airFar,
      pos: { x, y, z },
      gain: 0,
    }
    this.emitters.push(emitter)
    return emitter
  }

  // 通用柴油机：低频谱 + 点火颤动
  _buildDiesel(emitter, { freq = 42, lp = 240, flutter = 8.5, detune = 0 } = {}) {
    const ctx = this.ctx
    const lpNode = ctx.createBiquadFilter()
    lpNode.type = 'lowpass'
    lpNode.frequency.value = lp
    lpNode.Q.value = 0.8
    const gain = ctx.createGain()
    gain.gain.value = 0
    lpNode.connect(gain)
    gain.connect(emitter.input)
    const mk = (type, f, det = 0) => {
      const o = ctx.createOscillator()
      o.type = type
      o.frequency.value = f
      o.detune.value = det
      o.connect(lpNode)
      o.start()
      return o
    }
    const o1 = mk('sawtooth', freq, detune)
    const o2 = mk('triangle', freq * 0.5)
    const o3 = mk('sawtooth', freq * 2, 6)
    const lfo = ctx.createOscillator()
    lfo.frequency.value = flutter
    const lfoGain = ctx.createGain()
    lfoGain.gain.value = 0.014
    lfo.connect(lfoGain)
    lfoGain.connect(gain.gain)
    lfo.start()
    return { o1, o2, o3, gain, lpNode, lfo, lfoGain }
  }

  _setDiesel(d, { running, load, base, freq, tone = 1, sub = 0.5 }) {
    const now = this.ctx.currentTime
    d.gain.gain.setTargetAtTime(running ? base + 0.03 * load : 0, now, 0.08)
    const f = (running ? freq + 5.5 * load : freq * 0.7) * tone
    d.o1.frequency.setTargetAtTime(f, now, 0.12)
    d.o2.frequency.setTargetAtTime(f * sub, now, 0.12)
    d.o3.frequency.setTargetAtTime(f * 2, now, 0.12)
  }

  _buildEquipment() {
    // 挖掘机：土方区东侧 3 台，位置取各自模型原点
    for (const [idx, rig] of this.excRigs.entries()) {
      const p = worldPositionOf(rig.rig?.root)
      if (!p) continue
      const tone = 1 + idx * 0.045
      const em = this._addEmitter({
        name: rig.label,
        x: p.x,
        y: p.y + 1.5,
        z: p.z,
        ref: 16 + idx * 2,
        maxGain: 1,
        airNear: 8000,
        airFar: 1400,
      })
      const diesel = this._buildDiesel(em, { freq: 42, lp: 250, flutter: 8.6 + idx * 0.9, detune: idx * 3 })
      // 液压泵：只在动臂/斗杆动作时明显
      const hydOsc = this.ctx.createOscillator()
      hydOsc.type = 'triangle'
      hydOsc.frequency.value = 520 * tone
      const hydBp = this.ctx.createBiquadFilter()
      hydBp.type = 'bandpass'
      hydBp.frequency.value = 560 * tone
      hydBp.Q.value = 1.2
      const hydGain = this.ctx.createGain()
      hydGain.gain.value = 0
      hydOsc.connect(hydBp)
      hydBp.connect(hydGain)
      hydGain.connect(em.input)
      hydOsc.start()
      this.excavators.push({
        em,
        rig,
        tone,
        diesel,
        hydOsc,
        hydBp,
        hydGain,
        prevTime: rig.time,
        load: 0,
      })
    }

    // 自卸翻斗车 1 号：负责把土方区挖出的土装车外运
    if (this.truckRig) {
      const p = worldPositionOf(this.truckRig.rig?.root)
      if (p) {
        const em = this._addEmitter({
          name: this.truckRig.label,
          x: p.x,
          y: p.y + 1.8,
          z: p.z,
          ref: 16,
          maxGain: 0.95,
          airNear: 8000,
          airFar: 1400,
        })
        const diesel = this._buildDiesel(em, { freq: 38, lp: 230, flutter: 7.2, detune: 4 })
        const hydOsc = this.ctx.createOscillator()
        hydOsc.type = 'triangle'
        hydOsc.frequency.value = 460
        const hydBp = this.ctx.createBiquadFilter()
        hydBp.type = 'bandpass'
        hydBp.frequency.value = 540
        hydBp.Q.value = 1.5
        const hydGain = this.ctx.createGain()
        hydGain.gain.value = 0
        hydOsc.connect(hydBp)
        hydBp.connect(hydGain)
        hydGain.connect(em.input)
        hydOsc.start()
        this.dumpTruck = {
          em,
          rig: this.truckRig,
          diesel,
          hydOsc,
          hydBp,
          hydGain,
          prevTime: this.truckRig.time,
          load: 0,
          hydLoad: 0,
        }
      }
    }

    // 基坑水泥搅拌车：发动机 + 滚筒搅拌湿料
    for (const [idx, rig] of this.mixerRigs.entries()) {
      const p = worldPositionOf(rig.rig?.root)
      if (!p) continue
      const tone = 1 + idx * 0.05
      const em = this._addEmitter({
        name: rig.label,
        x: p.x,
        y: p.y + 1.6,
        z: p.z,
        ref: 20,
        maxGain: 0.85,
        airNear: 6500,
        airFar: 1300,
      })
      const diesel = this._buildDiesel(em, { freq: 40, lp: 220, flutter: 6.4 + idx * 0.5, detune: idx * 2 })
      const drum = this._loopNoise(em.input, { type: 'lowpass', freq: 240, Q: 0.8, gain: 0 })
      const slosh = this._loopNoise(em.input, { type: 'bandpass', freq: 480, Q: 0.9, gain: 0 })
      this.mixers.push({ em, rig, tone, diesel, drum, slosh })
    }

    // 塔吊：只有回转/起升/变幅在动时才响
    if (this.crane?.available) {
      const p = worldPositionOf(this.crane.root)
      if (p) {
        const em = this._addEmitter({
          name: '塔吊',
          x: p.x,
          y: 16,
          z: p.z,
          ref: 24,
          maxGain: 0.8,
          airNear: 6500,
          airFar: 1400,
        })
        const slewOsc1 = this.ctx.createOscillator()
        slewOsc1.type = 'sawtooth'
        slewOsc1.frequency.value = 140
        const slewOsc2 = this.ctx.createOscillator()
        slewOsc2.type = 'triangle'
        slewOsc2.frequency.value = 280
        const slewBp = this.ctx.createBiquadFilter()
        slewBp.type = 'bandpass'
        slewBp.frequency.value = 300
        slewBp.Q.value = 0.9
        const slewGain = this.ctx.createGain()
        slewGain.gain.value = 0
        slewOsc1.connect(slewBp)
        slewOsc2.connect(slewBp)
        slewBp.connect(slewGain)
        slewGain.connect(em.input)
        slewOsc1.start()
        slewOsc2.start()

        const winchOsc = this.ctx.createOscillator()
        winchOsc.type = 'triangle'
        winchOsc.frequency.value = 260
        const winchBp = this.ctx.createBiquadFilter()
        winchBp.type = 'bandpass'
        winchBp.frequency.value = 380
        winchBp.Q.value = 1.1
        const winchGain = this.ctx.createGain()
        winchGain.gain.value = 0
        winchOsc.connect(winchBp)
        winchBp.connect(winchGain)
        winchGain.connect(em.input)
        winchOsc.start()
        this.craneLayer = {
          em,
          slewOsc1,
          slewOsc2,
          slewBp,
          slewGain,
          winchOsc,
          winchBp,
          winchGain,
          prevRope: this.crane.ropeLen,
          prevTrolley: this.crane.trolleyR,
          winchLevel: 0,
        }
      }
    }

    // 材料堆场 / 钢筋加工区（zones.js 中 material 区中心约 x=30, z=10）
    {
      const em = this._addEmitter({
        name: '材料堆场 / 钢筋加工区',
        x: 31,
        y: 1.6,
        z: 9,
        ref: 19,
        maxGain: 0.9,
        airNear: 6000,
        airFar: 1600,
      })
      this.yardLayer = { em, grinder: 4.5, hammer: 9.5 }
    }

    // 主体结构楼层内（4 栋楼中部，layout.js：x≈-16, z≈13）
    {
      const em = this._addEmitter({
        name: '主体结构楼层内',
        x: -16,
        y: 5,
        z: 13,
        ref: 26,
        maxGain: 0.8,
        airNear: 5000,
        airFar: 1200,
      })
      this.structureLayer = { em, hammer: 7 }
    }

    // 2 号翻斗车：位置每帧跟着车走
    if (this.truck2?.available) {
      const tp = this.truck2.truck.position
      const em = this._addEmitter({
        name: '2 号翻斗车',
        x: tp.x,
        y: tp.y + 1.6,
        z: tp.z,
        ref: 13,
        maxGain: 1,
        airNear: 8500,
        airFar: 1600,
      })
      const diesel = this._buildDiesel(em, { freq: 38, lp: 240, flutter: 7.4, detune: 3 })
      const road = this._loopNoise(em.input, { type: 'lowpass', freq: 360, Q: 0.6, gain: 0 })
      this.truck2Layer = { em, diesel, road, prevV: 0, beepTimer: 0, load: 0 }
    }
  }

  /* ---------- 一次性音色 ---------- */
  _recordEvent(label) {
    this.eventCount += 1
    this.lastEvent = label
    this.lastEventAt = performance.now()
  }

  _tone(emitter, { t = 0, freq, freqEnd, dur = 0.2, type = 'sine', gain = 0.1, attack = 0.008, lp = 0, curve = 'decay' }) {
    if (!this.ctx || !emitter) return
    const ctx = this.ctx
    const now = ctx.currentTime + Math.max(0, t)
    const osc = ctx.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(Math.max(20, freq), now)
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + dur)
    const g = ctx.createGain()
    const peak = Math.max(0.0002, gain)
    g.gain.setValueAtTime(0.0001, now)
    if (curve === 'pour') {
      g.gain.exponentialRampToValueAtTime(peak, now + Math.max(0.01, attack))
      g.gain.setValueAtTime(peak, now + Math.max(attack, dur * 0.6))
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur)
    } else {
      g.gain.exponentialRampToValueAtTime(peak, now + Math.max(0.003, attack))
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur)
    }
    let filter = null
    let tail = osc
    if (lp) {
      filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = lp
      filter.Q.value = 0.7
      osc.connect(filter)
      tail = filter
    }
    tail.connect(g)
    g.connect(emitter.input)
    osc.start(now)
    osc.stop(now + dur + 0.06)
    osc.onended = () => {
      try { osc.disconnect() } catch {}
      try { tail.disconnect() } catch {}
      try { g.disconnect() } catch {}
      if (filter) { try { filter.disconnect() } catch {} }
    }
  }

  _noiseBurst(emitter, { t = 0, dur = 0.4, type = 'bandpass', freq = 1200, Q = 1, gain = 0.12, rate = 1, attack = 0.01, curve = 'decay' }) {
    if (!this.ctx || !emitter) return
    const ctx = this.ctx
    const now = ctx.currentTime + Math.max(0, t)
    const src = ctx.createBufferSource()
    src.buffer = this._noiseBuffer()
    src.loop = true
    src.playbackRate.value = rate
    const filter = ctx.createBiquadFilter()
    filter.type = type
    filter.frequency.value = freq
    filter.Q.value = Q
    const g = ctx.createGain()
    const peak = Math.max(0.0002, gain)
    g.gain.setValueAtTime(0.0001, now)
    if (curve === 'pour') {
      g.gain.exponentialRampToValueAtTime(peak, now + Math.max(0.02, attack))
      g.gain.setValueAtTime(peak, now + Math.max(attack, dur * 0.55))
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur)
    } else {
      g.gain.exponentialRampToValueAtTime(peak, now + Math.max(0.004, attack))
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur)
    }
    src.connect(filter)
    filter.connect(g)
    g.connect(emitter.input)
    src.start(now, Math.random() * 1.5)
    src.stop(now + dur + 0.06)
    src.onended = () => {
      try { src.disconnect() } catch {}
      try { filter.disconnect() } catch {}
      try { g.disconnect() } catch {}
    }
  }

  _playMetalClank(emitter, gain = 0.035, freq = 1700) {
    this._noiseBurst(emitter, { dur: 0.16, type: 'bandpass', freq, Q: 7, gain, attack: 0.002 })
    this._noiseBurst(emitter, { t: 0.035, dur: 0.2, type: 'bandpass', freq: freq * 1.33, Q: 9, gain: gain * 0.5, attack: 0.002 })
  }

  _playExcavatorScrape(exc) {
    const speed = clamp(exc.rig.speed || 1, 0.6, 2)
    const dur = 1.5 / speed
    this._noiseBurst(exc.em, { dur, type: 'bandpass', freq: 1450, Q: 1.0, gain: 0.12, attack: 0.16, curve: 'pour' })
    this._noiseBurst(exc.em, { dur: dur * 0.9, type: 'lowpass', freq: 420, Q: 0.6, gain: 0.085, attack: 0.18, curve: 'pour' })
    this._recordEvent(`${exc.rig.label}：挖土`)
  }

  _playExcavatorDump(emitter) {
    this._tone(emitter, { freq: 84, freqEnd: 46, dur: 0.3, gain: 0.21, attack: 0.01 })
    this._noiseBurst(emitter, { dur: 0.5, type: 'lowpass', freq: 900, Q: 0.7, gain: 0.1, attack: 0.015 })
    this._noiseBurst(emitter, { t: 0.03, dur: 0.42, type: 'bandpass', freq: 2100, Q: 1.1, gain: 0.045, attack: 0.02 })
    this._recordEvent('挖掘机：铲斗卸土')
  }

  _playSoilPour(emitter, dur = 1.8) {
    this._noiseBurst(emitter, { dur, type: 'bandpass', freq: 1150, Q: 0.75, gain: 0.15, attack: 0.2, curve: 'pour' })
    this._noiseBurst(emitter, { t: 0.05, dur: dur * 0.92, type: 'bandpass', freq: 2600, Q: 1.5, gain: 0.055, attack: 0.22, curve: 'pour' })
    this._noiseBurst(emitter, { t: 0.02, dur: dur * 0.95, type: 'lowpass', freq: 280, Q: 0.6, gain: 0.09, attack: 0.2, curve: 'pour' })
    this._tone(emitter, { t: 0.15, freq: 70, freqEnd: 44, dur: 0.5, gain: 0.09, attack: 0.03 })
    this._recordEvent('翻斗车 1 号：卸土')
  }

  _playHammerStrike(emitter, t, gain) {
    this._tone(emitter, { t, freq: 170 + Math.random() * 30, freqEnd: 95, dur: 0.085, type: 'triangle', gain, attack: 0.004 })
    this._noiseBurst(emitter, { t, dur: 0.07, type: 'bandpass', freq: 1900 + Math.random() * 500, Q: 3.2, gain: gain * 0.75, attack: 0.0015 })
  }

  _playHammerBurst(emitter, count = 5, interval = 0.32, gain = 0.055) {
    let t = 0
    for (let i = 0; i < count; i += 1) {
      this._playHammerStrike(emitter, t + (i ? Math.random() * 0.025 : 0), gain)
      t += interval * (0.9 + Math.random() * 0.2)
    }
  }

  _playGrinder(emitter, dur = 1.8) {
    if (!this.ctx || !emitter) return
    const ctx = this.ctx
    const now = ctx.currentTime
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = 3200
    bp.Q.value = 2.4
    const level = ctx.createGain()
    level.gain.value = 0.045
    const env = ctx.createGain()
    env.gain.setValueAtTime(0.0001, now)
    env.gain.linearRampToValueAtTime(1, now + 0.12)
    env.gain.setValueAtTime(1, now + Math.max(0.14, dur - 0.25))
    env.gain.linearRampToValueAtTime(0.0001, now + dur)
    bp.connect(level)
    level.connect(env)
    env.connect(emitter.input)
    const o1 = ctx.createOscillator()
    o1.type = 'sawtooth'
    o1.frequency.value = 2850
    const o2 = ctx.createOscillator()
    o2.type = 'square'
    o2.frequency.value = 3180
    o2.detune.value = 8
    o1.connect(bp)
    o2.connect(bp)
    const trem = ctx.createOscillator()
    trem.type = 'sine'
    trem.frequency.value = 17
    const tremGain = ctx.createGain()
    tremGain.gain.value = 0.012
    trem.connect(tremGain)
    tremGain.connect(level.gain)
    o1.start(now)
    o2.start(now)
    trem.start(now)
    const stopAt = now + dur + 0.06
    o1.stop(stopAt)
    o2.stop(stopAt)
    trem.stop(stopAt)
    o1.onended = () => {
      try { o1.disconnect() } catch {}
      try { o2.disconnect() } catch {}
      try { trem.disconnect() } catch {}
      try { tremGain.disconnect() } catch {}
      try { bp.disconnect() } catch {}
      try { level.disconnect() } catch {}
      try { env.disconnect() } catch {}
    }
    this._noiseBurst(emitter, { dur, type: 'bandpass', freq: 4200, Q: 1.8, gain: 0.02, attack: 0.12, curve: 'pour' })
    this._recordEvent('材料堆场：钢筋切割')
  }

  _playReverseBeep(emitter) {
    this._tone(emitter, { freq: 980, dur: 0.18, type: 'square', gain: 0.028, attack: 0.01, lp: 2600 })
    this.beeps += 1
    this._recordEvent('2 号翻斗车：倒车提示')
  }

  /* ---------- 各声源状态更新 ---------- */
  _updatePolicy(dt) {
    const risks = this.risks
    let emergency = false
    if (risks) {
      const active = risks.activeMap || {}
      const evac = !!risks.measureMap?.get?.('evac')?.active
      const powercut = !!risks.measureMap?.get?.('powercut')?.active
      // 失火、断电、广播疏散、切断电源时现场停工；机械故障只停 1 号挖机
      emergency = !!(active.fire || active.power || evac || powercut)
    }
    this._emergency = emergency
    const cordon = !!risks?.measureMap?.get?.('cordon')?.active
    const activityTarget = emergency ? 0 : (cordon ? 0.65 : 1)
    // 用指数平滑，帧率高低时过渡时间都接近 0.35s / 0.18s
    this._activity += (activityTarget - this._activity) * (1 - Math.exp(-dt / 0.35))
    const speaking = !!this.broadcast?.visualState?.active
    const duckTarget = speaking ? 0.42 : (emergency ? 0.7 : 1)
    this._duck += (duckTarget - this._duck) * (1 - Math.exp(-dt / 0.18))
    if (this.activityBus) this.activityBus.gain.setTargetAtTime(this._activity, this.ctx.currentTime, 0.12)
    this._applyMaster(0.08)
  }

  _updateExcavators(dt) {
    const now = this.ctx.currentTime
    for (const e of this.excavators) {
      const rig = e.rig
      const running = !!rig.running
      const t = rig.time
      const wanted = running ? ((t > 0.1 && t < 0.62) ? 1 : 0.38) : 0
      e.load += (wanted - e.load) * Math.min(1, dt * 3.5)
      this._setDiesel(e.diesel, { running, load: e.load, base: 0.07, freq: 42, tone: e.tone })
      e.hydGain.gain.setTargetAtTime(running ? 0.004 + 0.017 * e.load : 0, now, 0.1)
      e.hydOsc.frequency.setTargetAtTime((480 + 160 * e.load) * e.tone, now, 0.1)
      e.hydBp.frequency.setTargetAtTime((520 + 160 * e.load) * e.tone, now, 0.1)
      if (running && this._activity > 0.15) {
        if (crossedPhase(e.prevTime, t, 0.15)) this._playExcavatorScrape(e)
        if (crossedPhase(e.prevTime, t, 0.43)) this._playMetalClank(e.em, 0.028, 1650)
        if (crossedPhase(e.prevTime, t, 0.575)) this._playExcavatorDump(e.em)
      }
      e.prevTime = t
    }
  }

  _updateDumpTruck(dt) {
    const d = this.dumpTruck
    if (!d) return
    const now = this.ctx.currentTime
    const rig = d.rig
    const running = !!rig.running
    const t = rig.time
    const working = running && t > 0.28 && t < 0.82
    const wanted = running ? (working ? 0.95 : 0.38) : 0
    d.load += (wanted - d.load) * Math.min(1, dt * 3.5)
    this._setDiesel(d.diesel, { running, load: d.load, base: 0.062, freq: 38, tone: 1 })
    const raise = running && t > 0.3 && t < 0.45
    const lower = running && t > 0.56 && t < 0.8
    const hydWanted = raise || lower ? 1 : 0
    d.hydLoad += (hydWanted - d.hydLoad) * Math.min(1, dt * 5)
    d.hydGain.gain.setTargetAtTime(running ? 0.017 * d.hydLoad : 0, now, 0.1)
    const hydFreq = raise ? 680 : 480
    d.hydOsc.frequency.setTargetAtTime(hydFreq, now, 0.15)
    d.hydBp.frequency.setTargetAtTime(hydFreq * 1.15, now, 0.15)
    if (running && this._activity > 0.15) {
      const speed = clamp(rig.speed || 1, 0.6, 2)
      if (crossedPhase(d.prevTime, t, 0.435)) this._playMetalClank(d.em, 0.032, 1450)
      if (crossedPhase(d.prevTime, t, 0.455)) this._playSoilPour(d.em, 1.85 / speed)
      if (crossedPhase(d.prevTime, t, 0.575)) this._playMetalClank(d.em, 0.034, 1500)
      if (crossedPhase(d.prevTime, t, 0.795)) {
        this._tone(d.em, { freq: 78, freqEnd: 44, dur: 0.28, gain: 0.16, attack: 0.012 })
        this._recordEvent('翻斗车 1 号：车斗落位')
      }
    }
    d.prevTime = t
  }

  _updateMixers(dt) {
    const now = this.ctx.currentTime
    for (const m of this.mixers) {
      const rig = m.rig
      const running = !!rig.running
      this._setDiesel(m.diesel, { running, load: 0.55, base: 0.062, freq: 40, tone: m.tone })
      m.drum.gain.gain.setTargetAtTime(running ? 0.028 : 0, now, 0.15)
      const swirl = 0.5 + 0.5 * Math.sin(rig.angle || 0)
      m.slosh.gain.gain.setTargetAtTime(running ? 0.01 + 0.009 * swirl : 0, now, 0.08)
    }
  }

  _updateCrane(dt) {
    const layer = this.craneLayer
    const crane = this.crane
    if (!layer || !crane?.available) return
    const now = this.ctx.currentTime
    const slewMag = Math.min(1, Math.abs(crane.slewSpeed || 0) / 4)
    layer.slewGain.gain.setTargetAtTime(crane.slewOn ? 0.02 + 0.024 * slewMag : 0, now, 0.12)
    layer.slewOsc1.frequency.setTargetAtTime(120 + 40 * slewMag, now, 0.15)
    layer.slewOsc2.frequency.setTargetAtTime(240 + 80 * slewMag, now, 0.15)
    layer.slewBp.frequency.setTargetAtTime(260 + 120 * slewMag, now, 0.15)

    const dRope = Math.abs((crane.ropeLen ?? 0) - layer.prevRope)
    const dTrolley = Math.abs((crane.trolleyR ?? 0) - layer.prevTrolley)
    const rate = Math.max(dRope / Math.max(dt, 0.001), (dTrolley / Math.max(dt, 0.001)) * 0.6)
    layer.winchLevel += (Math.min(1, rate / 2.2) - layer.winchLevel) * Math.min(1, dt * 5)
    layer.winchGain.gain.setTargetAtTime(0.03 * layer.winchLevel, now, 0.1)
    layer.winchOsc.frequency.setTargetAtTime(220 + 160 * layer.winchLevel, now, 0.1)
    layer.winchBp.frequency.setTargetAtTime(340 + 180 * layer.winchLevel, now, 0.1)
    layer.prevRope = crane.ropeLen ?? 0
    layer.prevTrolley = crane.trolleyR ?? 0
  }

  _updateTruck2(dt) {
    const truck = this.truck2
    const layer = this.truck2Layer
    if (!truck?.available || !layer) return
    const now = this.ctx.currentTime
    const tp = truck.truck.position
    layer.em.pos.x = tp.x
    layer.em.pos.y = tp.y + 1.6
    layer.em.pos.z = tp.z
    const v = Math.abs(truck.v || 0)
    const running = !!truck.running || v > 0.05
    const sp = Math.min(1, v / 5)
    layer.load += ((running ? 0.5 + 0.5 * sp : 0) - layer.load) * Math.min(1, dt * 4)
    this._setDiesel(layer.diesel, { running, load: layer.load, base: 0.07, freq: 38, tone: 1 })
    layer.road.gain.gain.setTargetAtTime(running ? 0.004 + 0.018 * sp : 0, now, 0.1)

    const reversing = !!truck.running && truck.s < truck.route.sReverseEnd && v > 0.2
    if (reversing && this._activity > 0.15) {
      layer.beepTimer -= dt
      if (layer.beepTimer <= 0) {
        layer.beepTimer = 1.05
        this._playReverseBeep(layer.em)
      }
    } else {
      layer.beepTimer = 0
    }
    if (layer.prevV > 0.7 && v < 0.08) {
      this._noiseBurst(layer.em, { dur: 0.45, type: 'highpass', freq: 2400, Q: 0.6, gain: 0.04, attack: 0.01, curve: 'pour' })
      this._recordEvent('2 号翻斗车：驻车放气')
    }
    layer.prevV = v
  }

  // 材料堆场、主体结构的间歇性作业声，按施工总活动度推进
  _updateScheduled(dt) {
    const work = this._activity
    if (work < 0.2) return
    const pace = Math.max(0.3, work)
    const yard = this.yardLayer
    if (yard) {
      yard.grinder -= dt * pace
      yard.hammer -= dt * pace
      if (yard.grinder <= 0) {
        yard.grinder = 14 + Math.random() * 11
        this._playGrinder(yard.em, 1.6 + Math.random() * 0.9)
      }
      if (yard.hammer <= 0) {
        yard.hammer = 10 + Math.random() * 8
        this._playHammerBurst(yard.em, 4 + Math.floor(Math.random() * 3), 0.3, 0.06)
        this._recordEvent('材料堆场：模板锤击')
      }
    }
    const st = this.structureLayer
    if (st) {
      st.hammer -= dt * pace
      if (st.hammer <= 0) {
        st.hammer = 13 + Math.random() * 10
        this._playHammerBurst(st.em, 4 + Math.floor(Math.random() * 4), 0.38, 0.05)
        this._recordEvent('主体结构：模板锤击')
      }
    }
  }

  // 相机距离衰减、空气低通、左右声像，约 14Hz 更新一次
  _updateSpatial(dt, force = false) {
    this._spatialAcc += dt
    if (!force && this._spatialAcc < 0.07) return
    this._spatialAcc = 0
    const cam = this.viewer?.camera
    if (!cam || !this.ctx) return
    cam.getWorldPosition(this._camPos)
    this._right.set(1, 0, 0).applyQuaternion(cam.quaternion)
    const now = this.ctx.currentTime
    for (const em of this.emitters) {
      const dx = em.pos.x - this._camPos.x
      const dy = em.pos.y - this._camPos.y
      const dz = em.pos.z - this._camPos.z
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
      const horiz = Math.hypot(dx, dz) || 1
      const gain = em.maxGain / (1 + Math.pow(dist / em.ref, 1.35))
      const side = (dx * this._right.x + dz * this._right.z) / horiz
      const pan = clamp(side * 0.9, -0.85, 0.85)
      const cutoff = em.airNear + (em.airFar - em.airNear) * Math.min(1, dist / 140)
      em.spatial.gain.setTargetAtTime(gain, now, 0.12)
      em.gain = gain
      if (em.panner) em.panner.pan.setTargetAtTime(pan, now, 0.12)
      em.air.frequency.setTargetAtTime(cutoff, now, 0.15)
    }
  }

  getLevel() {
    if (!this.analyser) return 0
    if (!this._levelBuf) this._levelBuf = new Float32Array(this.analyser.fftSize)
    this.analyser.getFloatTimeDomainData(this._levelBuf)
    let sum = 0
    for (let i = 0; i < this._levelBuf.length; i += 1) sum += this._levelBuf[i] * this._levelBuf[i]
    return Math.sqrt(sum / this._levelBuf.length)
  }

  update(dt) {
    if (!this.ctx) return
    if (!this.enabled) return
    const step = Math.min(Math.max(dt, 0), 0.1)
    this._time += step
    this._updatePolicy(step)
    this._updateExcavators(step)
    this._updateDumpTruck(step)
    this._updateMixers(step)
    this._updateCrane(step)
    this._updateTruck2(step)
    this._updateScheduled(step)
    this._updateSpatial(step)
  }

  dispose() {
    try { this.ctx?.close() } catch {}
    this.ctx = null
    this.master = null
    this.activityBus = null
    this.bedBus = null
    this.analyser = null
    this.emitters = []
  }
}
