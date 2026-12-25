// 工地应急广播：真实警报录音 + 中文语音播报（预生成神经网络语音 / SpeechSynthesis）
// 每种风险播放对应的真实录音警报，再播报“什么危险 + 撤离/应对措施”；
// 全部解除后播报警报解除与返岗通知。

// 警报声源：统一使用用户提供的 119 火警警报录音（爱给网），已裁掉片头静音、做响度归一与首尾防爆音处理
// 三种险情共用这一条警报声，触发任一风险都会循环播放
const ALARM_CLIP_URL = '/audio/alarm/alarm-119.mp3'
const ALARM_CLIPS = {
  fire: { url: ALARM_CLIP_URL, gain: 0.42 },
  power: { url: ALARM_CLIP_URL, gain: 0.4 },
  machine: { url: ALARM_CLIP_URL, gain: 0.46 },
}
const ALARM_CLIP_OUT = 0.62

const ALARM_STATUS = {
  fire: '应急广播 · 火警播报',
  power: '应急广播 · 断电通知',
  machine: '应急广播 · 机械故障通知',
}

export const RISK_TEXT = {
  fire: '火警！火警！仓库区域发生火情，请全体人员立即停止作业，做好撤离准备。',
  power: '断电！断电！现场供电中断，应急照明已启动，请全体人员远离配电箱，有序撤离至安全区域。',
  machine: '机械故障！挖掘机 1 号发生故障，请操作人员立即停机，无关人员远离材料堆场作业区。',
}

export const MEASURE_TEXT = {
  plan: '应急预案已启动，现场处置小组请立即到位。',
  evac: '广播疏散开始，请全体人员立即撤离至南大门内侧集合点，各班组清点人数。',
  cordon: '警戒隔离已设置，请勿靠近危险区域。',
  spray: '消防灭火已展开，水枪正在压制火势。',
  powercut: '电源已切断，现场启用应急照明。',
}

const MEASURE_STATUS = {
  plan: '应急广播 · 应急预案',
  evac: '应急广播 · 疏散指令',
  cordon: '应急广播 · 警戒隔离',
  spray: '应急广播 · 消防灭火',
  powercut: '应急广播 · 切断电源',
}

export const FIRE_OUT_TEXT = '明火已扑灭，现场正在排烟降温。'

// 后台常用通知模板，与 admin/main.js 的 PRESETS 文本一致，现场直接播放预生成语音
export const NOTICE_TEXTS = [
  '今日班前会提醒：请各班组检查安全帽、安全带佩戴情况，规范使用临边防护。',
  '现场风力较大，请塔吊班组严格按照吊装方案作业，六级以上大风立即停止吊装。',
  '请各班组将施工废料分类堆放至指定区域，保持消防通道和安全出口畅通。',
  '即将进行材料吊装作业，请无关人员远离塔吊回转半径范围，注意避让。',
  '今日气温较高，请各班组注意防暑降温，合理安排作业时间，及时补充水分。',
]

// 预生成的施工现场广播语音（神经网络语音），以文本精确匹配播放；
// 管理员自定义的其它播报内容仍回退到浏览器语音合成
const AUDIO_BASE = '/audio/broadcast/'
const VOICE_AUDIO = new Map([
  [RISK_TEXT.fire, `${AUDIO_BASE}risk-fire.mp3`],
  [RISK_TEXT.power, `${AUDIO_BASE}risk-power.mp3`],
  [RISK_TEXT.machine, `${AUDIO_BASE}risk-machine.mp3`],
  [MEASURE_TEXT.plan, `${AUDIO_BASE}measure-plan.mp3`],
  [MEASURE_TEXT.evac, `${AUDIO_BASE}measure-evac.mp3`],
  [MEASURE_TEXT.cordon, `${AUDIO_BASE}measure-cordon.mp3`],
  [MEASURE_TEXT.spray, `${AUDIO_BASE}measure-spray.mp3`],
  [MEASURE_TEXT.powercut, `${AUDIO_BASE}measure-powercut.mp3`],
  [FIRE_OUT_TEXT, `${AUDIO_BASE}fire-out.mp3`],
  ...NOTICE_TEXTS.map((text, i) => [text, `${AUDIO_BASE}notice-${i + 1}.mp3`]),
])

// 轻微削波，模拟号角喇叭的失真感
function makeSaturationCurve(amount = 1.35, count = 1024) {
  const curve = new Float32Array(count)
  const norm = Math.tanh(amount)
  for (let i = 0; i < count; i += 1) {
    const x = (i / (count - 1)) * 2 - 1
    curve[i] = Math.tanh(x * amount) / norm
  }
  return curve
}

// 三种险情的警报节奏各不相同：火警是急促双音，断电是两短声，机械故障是慢速起伏警报
const ALARM_PATTERNS = {
  fire: {
    gain: 0.3,
    lp: 2300,
    notes: [
      { f: 980, d: 0.27, gap: 0.03, type: 'sawtooth' },
      { f: 740, d: 0.27, gap: 0.03, type: 'sawtooth' },
      { f: 980, d: 0.27, gap: 0.03, type: 'sawtooth' },
      { f: 740, d: 0.27, gap: 0.2, type: 'sawtooth' },
    ],
  },
  power: {
    gain: 0.28,
    lp: 1800,
    notes: [
      { f: 720, d: 0.15, gap: 0.12, type: 'square' },
      { f: 720, d: 0.15, gap: 0.95, type: 'square' },
    ],
  },
  machine: {
    gain: 0.26,
    lp: 1500,
    notes: [
      { f: 560, f2: 1080, d: 0.85, gap: 0.03, type: 'sawtooth' },
      { f: 1080, f2: 560, d: 0.85, gap: 0.12, type: 'sawtooth' },
    ],
  },
}

export class SiteBroadcast {
  constructor() {
    this.ctx = null
    this.master = null
    this.alarmBus = null
    this.voiceBus = null
    this._voiceAudio = null
    this._voiceSource = null
    this._speakGen = 0
    this.alarmKind = null
    this.alarmGain = 0.42
    this._alarmGen = 0
    this._alarmTimer = null
    this._nodes = new Set()
    // 真实警报录音：原始数据、解码后的音频缓冲、当前循环播放的源节点
    this.alarmClipOut = null
    this.alarmClipIn = null
    this._alarmChain = null
    this._alarmClip = null
    this._alarmRaw = new Map()
    this._alarmBuffers = new Map()
    this._alarmLoads = new Map()
    this._riskSpeechTimer = null
    this._chimeTimer = null
    this._holdStatus = false
    this.statusText = '待命'
    this.queue = []
    this.speaking = false
    this._speakingUtter = null
    this._speakTimer = null
    this._voices = []
    this._chimeOn = false
    this._cueKind = null
    this._cueUntil = 0
    this._visualListeners = []
    this._lastVisualKey = ''
    this.log = []
    this._warned = false
    // 页面加载后先取回警报录音的原始数据，第一次触发风险时可直接解码播放
    this._prefetchAlarmRaw()
  }

  /* ---------- 初始化（必须在用户点击之后调用，浏览器才让出声） ---------- */
  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {})
      return true
    }
    const AC = window.AudioContext || window.webkitAudioContext
    try {
      if (!AC) throw new Error('AudioContext 不可用')
      this.ctx = new AC()
      this.master = this.ctx.createGain()
      this.master.gain.value = 0.82
      this.master.connect(this.ctx.destination)
      this.alarmBus = this.ctx.createGain()
      this.alarmBus.gain.value = this.alarmGain
      this.alarmBus.connect(this.master)
      this._buildVoiceChain()
      this._buildAlarmClipChain()
      this._warmAlarmClips()
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {})
    } catch (err) {
      this._warnOnce('音频初始化失败：' + (err?.message || err))
      this.ctx = null
    }
    if ('speechSynthesis' in window) {
      const load = () => {
        try { this._voices = window.speechSynthesis.getVoices() || [] } catch { this._voices = [] }
      }
      load()
      try { window.speechSynthesis.addEventListener('voiceschanged', load) } catch {
        try { window.speechSynthesis.onvoiceschanged = load } catch {}
      }
    }
    return !!this.ctx
  }

  // 语音专线：高通 + 中频增强 + 低通 + 轻微失真 + 压缩，再叠一点室外反射，听感更接近现场号角广播
  _buildVoiceChain() {
    if (!this.ctx || this.voiceBus) return
    const ctx = this.ctx
    const bus = ctx.createGain()
    bus.gain.value = 0.96
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 95
    hp.Q.value = 0.7
    const presence = ctx.createBiquadFilter()
    presence.type = 'peaking'
    presence.frequency.value = 1850
    presence.Q.value = 0.9
    presence.gain.value = 2.4
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 3800
    lp.Q.value = 0.7
    const shaper = ctx.createWaveShaper()
    shaper.curve = makeSaturationCurve(1.35)
    shaper.oversample = '2x'
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -20
    comp.knee.value = 18
    comp.ratio.value = 3.2
    comp.attack.value = 0.004
    comp.release.value = 0.22
    const tail = ctx.createGain()
    tail.gain.value = 1

    bus.connect(hp)
    hp.connect(presence)
    presence.connect(lp)
    lp.connect(shaper)
    shaper.connect(comp)
    comp.connect(tail)
    tail.connect(this.master)

    // 现场广播的轻微回声，音量很小，不影响清晰度
    const delay = ctx.createDelay(0.3)
    delay.delayTime.value = 0.11
    const feedback = ctx.createGain()
    feedback.gain.value = 0.16
    const wet = ctx.createGain()
    wet.gain.value = 0.12
    tail.connect(delay)
    delay.connect(feedback)
    feedback.connect(delay)
    delay.connect(wet)
    wet.connect(this.master)

    this.voiceBus = bus
    this._voiceChain = [bus, hp, presence, lp, shaper, comp, tail, delay, feedback, wet]
  }

  // 警报录音专线：同样经过现场号角的高通、中频增强、轻微失真、压缩和少量空间反射
  _buildAlarmClipChain() {
    if (!this.ctx || this.alarmClipOut) return
    const ctx = this.ctx
    const out = ctx.createGain()
    out.gain.value = ALARM_CLIP_OUT
    out.connect(this.master)
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 85
    hp.Q.value = 0.7
    const presence = ctx.createBiquadFilter()
    presence.type = 'peaking'
    presence.frequency.value = 1600
    presence.Q.value = 0.8
    presence.gain.value = 2.2
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 4600
    lp.Q.value = 0.7
    const shaper = ctx.createWaveShaper()
    shaper.curve = makeSaturationCurve(1.3)
    shaper.oversample = '2x'
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -16
    comp.knee.value = 16
    comp.ratio.value = 3
    comp.attack.value = 0.004
    comp.release.value = 0.2
    hp.connect(presence)
    presence.connect(lp)
    lp.connect(shaper)
    shaper.connect(comp)
    comp.connect(out)
    // 场地号角的少量空间回声
    const delay = ctx.createDelay(0.35)
    delay.delayTime.value = 0.13
    const feedback = ctx.createGain()
    feedback.gain.value = 0.14
    const wet = ctx.createGain()
    wet.gain.value = 0.1
    comp.connect(delay)
    delay.connect(feedback)
    feedback.connect(delay)
    delay.connect(wet)
    wet.connect(out)
    this.alarmClipIn = hp
    this.alarmClipOut = out
    this._alarmChain = [out, hp, presence, lp, shaper, comp, delay, feedback, wet]
  }

  /* ---------- 真实警报录音加载与播放 ---------- */
  _prefetchAlarmRaw() {
    if (typeof fetch !== 'function') return
    for (const cfg of Object.values(ALARM_CLIPS)) {
      if (this._alarmRaw.has(cfg.url)) continue
      fetch(cfg.url, { cache: 'force-cache' })
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .then((buf) => { if (buf) this._alarmRaw.set(cfg.url, buf) })
        .catch(() => {})
    }
  }

  _warmAlarmClips() {
    const urls = new Set(Object.values(ALARM_CLIPS).map((cfg) => cfg.url))
    for (const url of urls) this._ensureAlarmBuffer(url).catch(() => {})
  }

  _ensureAlarmBuffer(url) {
    if (!url || !this.ctx) return Promise.resolve(null)
    if (this._alarmBuffers.has(url)) return Promise.resolve(this._alarmBuffers.get(url))
    if (this._alarmLoads.has(url)) return this._alarmLoads.get(url)
    const task = (async () => {
      try {
        let raw = this._alarmRaw.get(url)
        if (!raw) {
          const res = await fetch(url, { cache: 'force-cache' })
          if (!res.ok) return null
          raw = await res.arrayBuffer()
          this._alarmRaw.set(url, raw)
        }
        const buf = await this.ctx.decodeAudioData(raw.slice(0))
        this._alarmBuffers.set(url, buf)
        return buf
      } catch (err) {
        this._warnOnce('警报录音解码失败：' + (err?.message || err))
        return null
      } finally {
        this._alarmLoads.delete(url)
      }
    })()
    this._alarmLoads.set(url, task)
    return task
  }

  _startAlarmClip(kind) {
    const cfg = ALARM_CLIPS[kind]
    const buf = cfg ? this._alarmBuffers.get(cfg.url) : null
    if (!buf || !cfg || !this.ctx || !this.alarmClipIn) return false
    this._stopAlarmClip(false)
    try {
      const ctx = this.ctx
      const source = ctx.createBufferSource()
      source.buffer = buf
      source.loop = true
      const voiceGain = ctx.createGain()
      voiceGain.gain.value = cfg.gain ?? 0.5
      source.connect(voiceGain)
      voiceGain.connect(this.alarmClipIn)
      source.start(0)
      this._alarmClip = { source, voiceGain, kind }
      this._log('alarm-clip', kind)
      return true
    } catch (err) {
      this._warnOnce('警报录音播放失败：' + (err?.message || err))
      return false
    }
  }

  _stopAlarmClip(fade = true) {
    const clip = this._alarmClip
    this._alarmClip = null
    if (!clip || !this.ctx) return
    const now = this.ctx.currentTime
    try {
      clip.source.onended = null
      if (fade) {
        clip.voiceGain.gain.cancelScheduledValues(now)
        clip.voiceGain.gain.setTargetAtTime(0.0001, now, 0.035)
        clip.source.stop(now + 0.25)
      } else {
        clip.source.stop(now)
      }
    } catch {}
    setTimeout(() => {
      try { clip.source.disconnect() } catch {}
      try { clip.voiceGain.disconnect() } catch {}
    }, fade ? 350 : 0)
  }

  _warnOnce(msg) {
    if (this._warned) return
    this._warned = true
    console.warn('[广播]', msg)
  }

  onVisual(fn) {
    if (typeof fn === 'function') this._visualListeners.push(fn)
    // 立刻同步一次当前状态
    this._refreshVisual(true)
  }

  get visualState() {
    const now = performance.now()
    let kind = this.alarmKind || null
    if (!kind) {
      const cueAlive = this._cueKind && (this._chimeOn || this.speaking || now < this._cueUntil)
      if (cueAlive) kind = this._cueKind
      else if (this.speaking) kind = 'notice'
    }
    return { active: !!kind, kind, status: this.statusText, alarm: this.alarmKind, speaking: this.speaking }
  }

  _refreshVisual(force = false) {
    const v = this.visualState
    const key = `${v.active}|${v.kind}|${v.status}`
    if (!force && key === this._lastVisualKey) return
    this._lastVisualKey = key
    for (const fn of this._visualListeners) {
      try { fn(v) } catch {}
    }
  }

  _log(type, text) {
    this.log.push({ t: Math.round(performance.now()), type, text })
    if (this.log.length > 80) this.log.shift()
  }

  /* ---------- 合成音 ---------- */
  _playTone(note, when = 0, bus = null) {
    if (!this.ctx) return
    const ctx = this.ctx
    const target = bus || this.alarmBus
    if (!target) return
    try {
      const t0 = ctx.currentTime + Math.max(0.005, when)
      const osc = ctx.createOscillator()
      osc.type = note.type || 'sine'
      osc.frequency.setValueAtTime(Math.max(30, note.f), t0)
      if (note.f2) osc.frequency.exponentialRampToValueAtTime(Math.max(30, note.f2), t0 + note.d)
      const gain = ctx.createGain()
      const vol = Math.max(0.0002, note.gain ?? 0.3)
      const attack = note.attack ?? 0.015
      const release = note.release ?? 0.045
      gain.gain.setValueAtTime(0.0001, t0)
      gain.gain.exponentialRampToValueAtTime(vol, t0 + attack)
      gain.gain.setValueAtTime(vol, t0 + Math.max(attack, note.d - release))
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + note.d)
      let tail = osc
      if (note.lp) {
        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        filter.frequency.value = note.lp
        filter.Q.value = 0.7
        osc.connect(filter)
        tail = filter
      }
      tail.connect(gain)
      gain.connect(target)
      osc.start(t0)
      osc.stop(t0 + note.d + 0.08)
      const node = { osc, gain, tail, filter: tail === osc ? null : tail }
      this._nodes.add(node)
      osc.onended = () => {
        this._nodes.delete(node)
        try { osc.disconnect() } catch {}
        try { gain.disconnect() } catch {}
        if (node.filter) { try { node.filter.disconnect() } catch {} }
      }
    } catch (err) {
      this._warnOnce('播放提示音失败：' + (err?.message || err))
    }
  }

  _stopAlarmNodes() {
    this._alarmGen += 1
    if (this._alarmTimer) {
      clearTimeout(this._alarmTimer)
      this._alarmTimer = null
    }
    if (!this.ctx) { this._nodes.clear(); return }
    const now = this.ctx.currentTime
    for (const n of [...this._nodes]) {
      try {
        n.gain.gain.cancelScheduledValues(now)
        n.gain.gain.setTargetAtTime(0.0001, now, 0.015)
        n.osc.stop(now + 0.06)
      } catch {}
    }
    this._nodes.clear()
  }

  /* ---------- 警报循环 ---------- */
  startAlarm(kind) {
    if (!ALARM_PATTERNS[kind]) kind = 'fire'
    if (!this.ctx) {
      const ok = this.ensure()
      if (!ok) { this.alarmKind = kind; this._refreshVisual(); return }
    }
    if (this.alarmKind === kind && (this._alarmClip || this._alarmTimer)) return
    // 新风险进来时取消还没落地的“解除播报”，避免先念解除又马上响火警
    if (this._speakTimer) { clearTimeout(this._speakTimer); this._speakTimer = null }
    this._stopAlarmNodes()
    this._stopAlarmClip()
    this._holdStatus = false
    this.alarmKind = kind
    this.statusText = ALARM_STATUS[kind] || '应急广播 · 警报'
    // 警报时保持外放音量，播报时会被压低一点
    try { this.alarmBus.gain.setTargetAtTime(this.speaking ? 0.2 : this.alarmGain, this.ctx.currentTime, 0.05) } catch {}
    this._duckAlarm(this.speaking)
    this._log('alarm', kind)

    // 优先播放真实录音警报；还没解码好时先用合成音兜底，解码完成后立刻无缝替换
    if (!this._startAlarmClip(kind)) {
      this._startToneAlarm(kind)
      this._ensureAlarmBuffer(ALARM_CLIPS[kind]?.url).then((buf) => {
        if (!buf) return
        if (this.alarmKind !== kind || this._alarmClip) return
        this._stopToneAlarm()
        if (!this._startAlarmClip(kind)) this._startToneAlarm(kind)
      })
    }
    this._refreshVisual()
  }

  // 兜底合成音：录音未就绪或加载失败时才用
  _startToneAlarm(kind) {
    const pat = ALARM_PATTERNS[kind]
    if (!pat) return
    const cycle = pat.notes.reduce((s, n) => s + n.d + (n.gap || 0), 0)
    const gen = this._alarmGen
    const loop = () => {
      if (gen !== this._alarmGen || this.alarmKind !== kind || this._alarmClip) return
      let t = 0.01
      for (const n of pat.notes) {
        this._playTone({ ...n, gain: (n.gain ?? 1) * pat.gain, lp: pat.lp }, t)
        t += n.d + (n.gap || 0)
      }
      this._alarmTimer = setTimeout(loop, Math.max(140, cycle * 1000 - 24))
    }
    loop()
  }

  _stopToneAlarm() {
    if (this._alarmTimer) {
      clearTimeout(this._alarmTimer)
      this._alarmTimer = null
    }
    this._stopAlarmNodes()
  }

  stopAlarm(silent = false) {
    this._stopAlarmNodes()
    this._stopAlarmClip()
    this.alarmKind = null
    if (!silent) this._refreshVisual()
  }

  /* ---------- 语音播报 ---------- */
  _pickVoice() {
    if (!('speechSynthesis' in window)) return null
    let list = this._voices
    if (!list || !list.length) {
      try { list = window.speechSynthesis.getVoices() || [] } catch { list = [] }
    }
    const zh = list.filter((v) => /zh[-_]?(CN|Hans|SG)/i.test(v.lang) || /chinese|中文|普通话|中文（/i.test(v.name))
    if (!zh.length) return null
    const score = (v) => {
      const name = v.name || ''
      let s = 0
      if (/Natural|Online|神经网络/i.test(name)) s += 4
      if (/Xiaoxiao|Yunjian|Yunyang|Yunxi|Xiaoyi/i.test(name)) s += 3
      if (/Huihui|Yaoyao|Kangkang|Tingting|Meijia|TianTian/i.test(name)) s += 1
      if (/zh[-_]CN/i.test(v.lang)) s += 1
      return s
    }
    return [...zh].sort((a, b) => score(b) - score(a))[0] || zh[0]
  }

  _duckAlarm(on) {
    if (!this.ctx || !this.alarmBus) return
    const target = on ? 0.2 : this.alarmGain
    try { this.alarmBus.gain.setTargetAtTime(target, this.ctx.currentTime, 0.06) } catch {}
    if (this.alarmClipOut) {
      const clipTarget = on ? ALARM_CLIP_OUT * 0.3 : ALARM_CLIP_OUT
      try { this.alarmClipOut.gain.setTargetAtTime(clipTarget, this.ctx.currentTime, 0.08) } catch {}
    }
  }

  _stopVoiceAudio() {
    const audio = this._voiceAudio
    const source = this._voiceSource
    this._voiceAudio = null
    this._voiceSource = null
    if (audio) {
      try { audio.onended = null; audio.onerror = null } catch {}
      try { audio.pause() } catch {}
      try { audio.removeAttribute('src'); audio.load() } catch {}
    }
    if (source) { try { source.disconnect() } catch {} }
  }

  // 立即打断当前语音（预生成音频或浏览器 TTS），用于优先播报、解除和重置
  _haltCurrentVoice() {
    this._speakGen += 1
    if (this._speakWatch) { clearTimeout(this._speakWatch); this._speakWatch = null }
    this._stopVoiceAudio()
    this._speakingUtter = null
    try { window.speechSynthesis?.cancel() } catch {}
    this.speaking = false
    this._duckAlarm(false)
  }

  speak(text, { priority = false } = {}) {
    if (!text) return
    const clean = String(text)
    const url = VOICE_AUDIO.get(clean) || null
    const canTTS = 'speechSynthesis' in window
    if (!url && !canTTS) {
      this._log('speech-unsupported', clean)
      this._refreshVisual()
      return
    }
    if (url) this.ensure()
    if (priority) {
      this.queue.length = 0
      if (this._speakTimer) { clearTimeout(this._speakTimer); this._speakTimer = null }
      this._haltCurrentVoice()
    }
    if (this.queue.length >= 5) {
      // 前面的指令还没播完时，丢弃过旧的排队，保证最新指令能播出
      this.queue.shift()
    }
    this.queue.push({ text: clean, url })
    this._log('speak-queue', clean)
    this._pumpSpeech()
    this._refreshVisual()
  }

  // 播放预生成的神经网络广播语音；加载或播放受限时自动退回语音合成
  _playVoiceClip(item, finish, gen) {
    if (!this.ctx) return false
    let audio = null
    let source = null
    try {
      audio = new Audio(item.url)
      audio.preload = 'auto'
      source = this.ctx.createMediaElementSource(audio)
    } catch {
      return false
    }
    const target = this.voiceBus || this.master
    if (!target) return false
    try { source.connect(target) } catch { return false }

    let fellBack = false
    const cleanup = () => {
      try { source.disconnect() } catch {}
      if (this._voiceAudio === audio) { this._voiceAudio = null; this._voiceSource = null }
    }
    const fallbackToTTS = () => {
      if (fellBack) return
      fellBack = true
      if (this._speakWatch) { clearTimeout(this._speakWatch); this._speakWatch = null }
      cleanup()
      if ('speechSynthesis' in window) {
        this._speakWithSynthesis(item, finish, gen)
      } else {
        finish()
      }
    }

    this._voiceAudio = audio
    this._voiceSource = source
    this.speaking = true
    this._duckAlarm(true)
    this._log('audio-start', item.url)
    this._refreshVisual()

    audio.onended = () => {
      if (this._voiceAudio !== audio) return
      if (this._speakWatch) { clearTimeout(this._speakWatch); this._speakWatch = null }
      cleanup()
      finish()
    }
    audio.onerror = () => {
      if (this._voiceAudio !== audio) return
      this._log('audio-error', item.url)
      fallbackToTTS()
    }
    if (this._speakWatch) clearTimeout(this._speakWatch)
    this._speakWatch = setTimeout(() => {
      this._speakWatch = null
      if (this._voiceAudio !== audio) return
      try { audio.pause() } catch {}
      cleanup()
      finish()
    }, 30000)

    const p = audio.play()
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        if (this._voiceAudio !== audio) return
        this._log('audio-blocked', item.url)
        fallbackToTTS()
      })
    }
    return true
  }

  // 浏览器语音合成：用于管理员临时输入的自定义播报内容
  _speakWithSynthesis(item, finish, gen) {
    let utter
    try {
      utter = new SpeechSynthesisUtterance(item.text)
    } catch {
      finish()
      return
    }
    utter.lang = 'zh-CN'
    utter.rate = 0.98
    utter.pitch = 0.94
    utter.volume = 1
    const voice = this._pickVoice()
    if (voice) utter.voice = voice
    this._speakingUtter = utter
    const localFinish = () => {
      if (gen !== this._speakGen) return
      if (this._speakingUtter !== utter) return
      this._speakingUtter = null
      finish()
    }
    utter.onstart = () => {
      if (this._speakingUtter !== utter) return
      this.speaking = true
      this._duckAlarm(true)
      this._log('speak-start', item.text.slice(0, 14))
      this._refreshVisual()
    }
    utter.onend = localFinish
    utter.onerror = localFinish
    this.speaking = true
    this._duckAlarm(true)
    this._refreshVisual()
    // 兜底：个别浏览器没有中文语音包时可能既不触发 end 也不报错，按字数和时长兜底收尾
    if (this._speakWatch) clearTimeout(this._speakWatch)
    this._speakWatch = setTimeout(localFinish, Math.max(2600, item.text.length * 300) + 1400)
    try {
      window.speechSynthesis.speak(utter)
    } catch (err) {
      this._warnOnce('语音播报失败：' + (err?.message || err))
      localFinish()
    }
  }

  _pumpSpeech() {
    if (this.speaking || !this.queue.length) {
      this._refreshVisual()
      return
    }
    const item = this.queue.shift()
    const gen = ++this._speakGen
    const finish = () => {
      if (gen !== this._speakGen) return
      if (this._speakWatch) { clearTimeout(this._speakWatch); this._speakWatch = null }
      this._voiceAudio = null
      this._voiceSource = null
      this._speakingUtter = null
      this.speaking = false
      this._duckAlarm(false)
      if (!this.alarmKind && !this.queue.length && !this._holdStatus) {
        this.statusText = '待命'
      }
      this._log('speak-end', item.text.slice(0, 14))
      // 40ms 再取下一条，避免部分浏览器在 cancel/end 瞬间 speak 被吞
      this._speakTimer = setTimeout(() => { this._speakTimer = null; this._pumpSpeech() }, 40)
      this._refreshVisual()
    }
    if (item.url && this._playVoiceClip(item, finish, gen)) return
    if ('speechSynthesis' in window) {
      this._speakWithSynthesis(item, finish, gen)
    } else {
      finish()
    }
  }

  _cancelSpeech() {
    this.queue.length = 0
    if (this._speakTimer) { clearTimeout(this._speakTimer); this._speakTimer = null }
    if (this._riskSpeechTimer) { clearTimeout(this._riskSpeechTimer); this._riskSpeechTimer = null }
    this._haltCurrentVoice()
  }

  /* ---------- 提示音 ---------- */
  _playChime(kind = 'notice') {
    if (!this.ensure() || !this.master) return
    this._chimeOn = true
    if (kind === 'allclear') {
      this._playTone({ f: 659, d: 0.22, type: 'sine', gain: 0.32 }, 0, this.master)
      this._playTone({ f: 880, d: 0.22, type: 'sine', gain: 0.32 }, 0.24, this.master)
      this._playTone({ f: 1046, d: 0.55, type: 'sine', gain: 0.32 }, 0.5, this.master)
    } else {
      this._playTone({ f: 740, d: 0.18, type: 'triangle', gain: 0.26 }, 0, this.master)
      this._playTone({ f: 988, d: 0.26, type: 'triangle', gain: 0.26 }, 0.2, this.master)
    }
    if (this._chimeTimer) clearTimeout(this._chimeTimer)
    this._chimeTimer = setTimeout(() => {
      this._chimeTimer = null
      this._chimeOn = false
      this._refreshVisual()
    }, kind === 'allclear' ? 1300 : 620)
    this._refreshVisual()
  }

  /* ---------- 对外事件 ---------- */
  // 风险触发：先响对应警报，约 0.9 秒后播报“危险 + 应对措施”
  triggerRisk(kind) {
    if (!ALARM_STATUS[kind]) return
    this.ensure()
    this._holdStatus = false
    this._cueKind = kind
    this.startAlarm(kind)
    if (this._riskSpeechTimer) clearTimeout(this._riskSpeechTimer)
    this._riskSpeechTimer = setTimeout(() => {
      this._riskSpeechTimer = null
      if (this.alarmKind === kind) {
        this.speak(RISK_TEXT[kind], { priority: true })
        this.statusText = ALARM_STATUS[kind]
        this._refreshVisual()
      }
    }, 900)
    this._refreshVisual()
  }

  // 处置措施（手动或自动）播报
  measure(key) {
    const text = MEASURE_TEXT[key]
    if (!text) return
    this.ensure()
    if (!this.alarmKind) {
      this._holdStatus = false
      this._cueKind = 'notice'
      this._cueUntil = performance.now() + 5000
      this.statusText = MEASURE_STATUS[key] || '应急广播 · 指令播报'
      this._playChime('notice')
      this.speak(text, { priority: true })
    } else {
      this.statusText = `${ALARM_STATUS[this.alarmKind]} · ${MEASURE_STATUS[key]?.replace('应急广播 · ', '') || '指令播报'}`
      this.speak(text)
    }
    this._refreshVisual()
  }

  // 后台管理员发来的自定义通知播报
  announce(text) {
    const clean = String(text || '').trim()
    if (!clean) return
    this.ensure()
    this._holdStatus = false
    this._cueKind = this.alarmKind ? this._cueKind : 'notice'
    this._cueUntil = performance.now() + 6000
    this.statusText = this.alarmKind ? `${ALARM_STATUS[this.alarmKind]} · 通知播报` : '应急广播 · 通知播报'
    if (!this.alarmKind) this._playChime('notice')
    this.speak(clean, { priority: !this.alarmKind })
    this._refreshVisual()
  }

  // 明火扑灭（风险仍在现场排烟阶段）
  fireOut() {
    this.ensure()
    this._holdStatus = false
    this._cueKind = this.alarmKind ? this._cueKind : 'notice'
    this._cueUntil = performance.now() + 4500
    this.statusText = '应急广播 · 明火已扑灭，继续警戒'
    this.speak(FIRE_OUT_TEXT, { priority: true })
    this._refreshVisual()
  }

  // 风险解除后调用：没有风险时立即收声回到待命；还有风险则把警报切到剩下那个
  resolve(risks) {
    this.ensure()
    if (!risks) { this.allClear(); return }
    const active = risks.list.filter((r) => r.active).map((r) => r.key)
    if (!active.length) {
      // 没有风险就不再播音：停警报、取消语音、熄灭喇叭和指示灯，界面回到“待命”
      this.allClear()
      return
    }
    // 还有别的风险：警报切到还在的那个
    if (!active.includes(this.alarmKind)) {
      this._holdStatus = false
      this.startAlarm(active[0])
    }
  }

  // 全部风险解除：静默收尾，不播音、不闪灯，喇叭回到待命
  allClear() {
    this._stopAlarmAndSpeech()
    if (this._chimeTimer) { clearTimeout(this._chimeTimer); this._chimeTimer = null }
    this._chimeOn = false
    this._holdStatus = false
    this._cueKind = null
    this._cueUntil = 0
    this.statusText = '待命'
    this._log('all-clear', 'standby')
    this._refreshVisual(true)
  }

  _stopAlarmAndSpeech() {
    this._stopAlarmNodes()
    this._stopAlarmClip()
    this.alarmKind = null
    this._cancelSpeech()
    this._chimeOn = false
  }

  reset() {
    this._stopAlarmAndSpeech()
    if (this._chimeTimer) { clearTimeout(this._chimeTimer); this._chimeTimer = null }
    this._holdStatus = false
    this._cueKind = null
    this._cueUntil = 0
    this.statusText = '待命'
    this._log('reset', '')
    this._lastVisualKey = ''
    this._refreshVisual(true)
  }

  dispose() {
    this.reset()
    try { window.speechSynthesis?.cancel() } catch {}
    try { this.ctx?.close() } catch {}
    this.ctx = null
    this.master = null
    this.alarmBus = null
    this.alarmClipOut = null
    this.alarmClipIn = null
    this._alarmChain = null
    this._alarmClip = null
    this._alarmBuffers.clear()
  }
}
