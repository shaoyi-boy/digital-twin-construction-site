// 现场状态服务：全局风险状态机、人员状态、设备状态、施工进度、广播与仿真数据
// 管理员在后台的每一次操作都会写库并通过 WebSocket 广播给所有前端
import { db, nowIso, addAudit, getSetting, setSetting } from './db.js'

export const RISK_KEYS = ['fire', 'power', 'machine']
export const MEASURE_KEYS = ['plan', 'evac', 'cordon', 'spray', 'powercut']
export const RISK_LABELS = { fire: '失火', power: '断电', machine: '机械故障' }
export const MEASURE_LABELS = {
  plan: '启动应急预案',
  evac: '广播疏散',
  cordon: '警戒隔离',
  spray: '消防灭火',
  powercut: '切断电源',
}

const FIRE_CHAIN = ['warehouse', 'material', 'crane', 'structure']
const FIRE_OUT_TEXT = '明火已扑灭，现场正在排烟降温。'
const RISK_TEXT = {
  fire: '火警！火警！仓库区域发生火情，请全体人员立即停止作业，做好撤离准备。',
  power: '断电！断电！现场供电中断，应急照明已启动，请全体人员远离配电箱，有序撤离至安全区域。',
  machine: '机械故障！挖掘机 1 号发生故障，请操作人员立即停机，无关人员远离材料堆场作业区。',
}
const MEASURE_TEXT = {
  plan: '应急预案已启动，现场处置小组请立即到位。',
  evac: '广播疏散开始，请全体人员立即撤离至南大门内侧集合点，各班组清点人数。',
  cordon: '警戒隔离已设置，请勿靠近危险区域。',
  spray: '消防灭火已展开，水枪正在压制火势。',
  powercut: '电源已切断，现场启用应急照明。',
}

const SYSTEM_USER = { id: null, displayName: '系统', role: 'system' }

const runtime = {
  io: null,
  version: 1,
  risks: { fire: false, power: false, machine: false },
  measures: { plan: false, evac: false, cordon: false, spray: false, powercut: false },
  notes: { fire: '', power: '', machine: '', measures: '' },
  autoMeasures: new Set(),
  timers: new Set(),
  fireTimers: new Set(),
  workerTimers: new Set(),
  workerGen: 0,
  simulatorRunning: true,
  simTimer: null,
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function initService(io) {
  runtime.io = io
  restoreState()
  runtime.simulatorRunning = getSetting('simulator_running', '1') !== '0'
  startSimulator()
}

// 服务重启后风险状态复位，避免上次演示留下的火情一直挂着
function restoreState() {
  const row = db.prepare('SELECT version FROM site_state WHERE id = 1').get()
  runtime.version = row ? row.version + 1 : 1
  runtime.risks = { fire: false, power: false, machine: false }
  runtime.measures = { plan: false, evac: false, cordon: false, spray: false, powercut: false }
  runtime.notes = { fire: '', power: '', machine: '', measures: '' }
  runtime.autoMeasures.clear()
  db.prepare("UPDATE workers SET status = '在岗', status_since = ?").run(nowIso())
  persistState('系统')
  syncDevices()
}

/* ------------------------------ 工具 ------------------------------ */
function later(delay, fn, bucket = runtime.timers) {
  const t = setTimeout(() => {
    bucket.delete(t)
    try { fn() } catch (err) { console.error('[site-service]', err) }
  }, delay)
  bucket.add(t)
  return t
}

function clearBucket(bucket) {
  for (const t of bucket) clearTimeout(t)
  bucket.clear()
}

function operatorOf(operator) {
  if (!operator) return SYSTEM_USER
  return {
    id: operator.id ?? null,
    displayName: operator.displayName || operator.display_name || '管理员',
    role: operator.role || 'admin',
  }
}

function logRiskEvent(riskType, action, detail, operator) {
  const op = operatorOf(operator)
  db.prepare(
    'INSERT INTO risk_events (ts, risk_type, action, detail, operator_id, operator_name) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(nowIso(), riskType, action, detail, op.id, op.displayName)
}

function logBroadcast(kind, riskType, text, operator) {
  const op = operatorOf(operator)
  const info = db.prepare(
    'INSERT INTO broadcast_logs (ts, kind, risk_type, text, operator_id, operator_name) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(nowIso(), kind, riskType, text, op.id, op.displayName)
  return Number(info.lastInsertRowid)
}

function activeRiskType() {
  return RISK_KEYS.find((k) => runtime.risks[k]) || 'general'
}

function persistState(userName = '') {
  const now = nowIso()
  db.prepare(
    `INSERT INTO site_state (id, version, risks, measures, notes, updated_at, updated_by)
     VALUES (1, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       version = excluded.version, risks = excluded.risks, measures = excluded.measures,
       notes = excluded.notes, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  ).run(
    runtime.version,
    JSON.stringify(runtime.risks),
    JSON.stringify(runtime.measures),
    JSON.stringify(runtime.notes),
    now,
    userName || '系统'
  )
}

function syncDevices() {
  const now = nowIso()
  const powerCut = runtime.risks.power || runtime.measures.powercut
  const anyRisk = RISK_KEYS.some((k) => runtime.risks[k])
  const upd = db.prepare('UPDATE devices SET status = ?, detail = ?, updated_at = ? WHERE code = ?')
  upd.run(
    powerCut ? '断电' : '正常',
    powerCut ? '市电已切断，应急照明投入' : '负荷约 180 kW，三相电压正常',
    now,
    'temp_power'
  )
  upd.run(
    anyRisk ? '播报中' : '待命',
    anyRisk ? '4 套号角喇叭在线 · 正在播报应急指令' : '4 套号角喇叭在线',
    now,
    'emergency_broadcast'
  )
  upd.run(
    runtime.risks.fire ? '联动中' : '正常',
    runtime.risks.fire ? '仓库区域烟感报警，联动排烟与喷淋' : '灭火器 24 具 · 消防水带就位',
    now,
    'fire_system'
  )
}

function refreshDerivedNotes() {
  const powerOn = runtime.risks.power || runtime.measures.powercut
  runtime.notes.power = powerOn ? '断电：现场供电中断，路灯逐排熄灭，应急灯已点亮' : ''
  if (runtime.measures.evac) runtime.notes.measures = '已广播疏散，人员按预案撤往集合点'
  else if (runtime.measures.plan) runtime.notes.measures = '已启动应急预案，成立现场处置小组'
  else runtime.notes.measures = ''
  if (!runtime.risks.fire) runtime.notes.fire = ''
  if (!runtime.risks.machine) runtime.notes.machine = ''
}

export function broadcastState() {
  runtime.version += 1
  syncDevices()
  persistState()
  const snapshot = getSnapshot()
  runtime.io?.emit('site:state', snapshot)
  return snapshot
}

/* ------------------------------ 人员状态 ------------------------------ */
function hazardZoneState() {
  const zones = new Set()
  let all = false
  if (runtime.measures.evac) all = true
  if (runtime.risks.power || runtime.measures.powercut) all = true
  if (runtime.risks.machine) zones.add('material')
  if (runtime.risks.fire) for (const z of FIRE_CHAIN) zones.add(z)
  return { zones, all }
}

function reconcileWorkers() {
  const { zones, all } = hazardZoneState()
  const now = nowIso()
  const rows = db.prepare('SELECT id, zone_key, status FROM workers').all()
  const setStatus = db.prepare('UPDATE workers SET status = ?, status_since = ? WHERE id = ?')
  for (const w of rows) {
    const inHazard = all || zones.has(w.zone_key)
    let target = w.status
    if (inHazard) {
      if (w.status === '在岗' || w.status === '返岗中') target = '撤离中'
    } else if (w.status === '撤离中' || w.status === '已撤离' || w.status === '返岗中') {
      target = '返岗中'
    }
    if (target !== w.status) setStatus.run(target, now, w.id)
  }
  const gen = ++runtime.workerGen
  later(4500, () => {
    if (runtime.workerGen !== gen) return
    db.prepare("UPDATE workers SET status = '已撤离', status_since = ? WHERE status = '撤离中'").run(nowIso())
    broadcastState()
  }, runtime.workerTimers)
  later(9000, () => {
    if (runtime.workerGen !== gen) return
    db.prepare("UPDATE workers SET status = '在岗', status_since = ? WHERE status = '返岗中'").run(nowIso())
    broadcastState()
  }, runtime.workerTimers)
}

/* ------------------------------ 风险与处置 ------------------------------ */
function setMeasureInternal(key, active, { auto = false, operator, riskType } = {}) {
  if (!MEASURE_KEYS.includes(key)) throw new HttpError(400, '未知的处置措施')
  if (runtime.measures[key] === active) return false
  const op = operatorOf(operator)
  runtime.measures[key] = active
  if (active && auto) runtime.autoMeasures.add(key)
  if (!active) runtime.autoMeasures.delete(key)
  refreshDerivedNotes()
  const label = MEASURE_LABELS[key]
  if (active) {
    logRiskEvent(riskType || activeRiskType(), 'measure', `${auto ? '自动展开处置' : '手动启用处置'}：${label}`, auto ? SYSTEM_USER : op)
    logBroadcast('measure', riskType || activeRiskType(), MEASURE_TEXT[key], op)
  } else {
    logRiskEvent(riskType || activeRiskType(), 'measure', `关闭处置：${label}`, op)
  }
  reconcileWorkers()
  return true
}

function activateRisk(kind, operator) {
  const op = operatorOf(operator)
  if (kind === 'fire') {
    runtime.risks.fire = true
    runtime.notes.fire = '失火：仓库内 起火'
    clearBucket(runtime.fireTimers)
    logRiskEvent('fire', 'trigger', '失火：仓库内 起火', op)
    logBroadcast('alarm', 'fire', RISK_TEXT.fire, op)
    // 与前端一致：7/11/15/19/23 秒自动展开处置
    for (const [sec, key] of [[7, 'plan'], [11, 'evac'], [15, 'cordon'], [19, 'spray'], [23, 'powercut']]) {
      later(sec * 1000, () => {
        if (!runtime.risks.fire) return
        if (setMeasureInternal(key, true, { auto: true, operator: op, riskType: 'fire' })) {
          broadcastState()
        }
      }, runtime.fireTimers)
    }
    // 明火扑灭提示与余烟散尽后的自动解除
    later(32000, () => {
      if (!runtime.risks.fire) return
      runtime.notes.fire = '明火已扑灭，现场余烟与蒸汽待散'
      logRiskEvent('fire', 'extinguish', '明火已扑灭，现场余烟与蒸汽待散', SYSTEM_USER)
      logBroadcast('fire_out', 'fire', FIRE_OUT_TEXT, op)
      broadcastState()
    }, runtime.fireTimers)
    later(38000, () => {
      if (!runtime.risks.fire) return
      finishFire(op, true)
    }, runtime.fireTimers)
  } else if (kind === 'power') {
    runtime.risks.power = true
    logRiskEvent('power', 'trigger', '断电：现场供电中断', op)
    logBroadcast('alarm', 'power', RISK_TEXT.power, op)
  } else if (kind === 'machine') {
    runtime.risks.machine = true
    runtime.notes.machine = '机械故障：挖掘机 1 号（作业）已停机检修，现场已布设警戒'
    logRiskEvent('machine', 'trigger', '机械故障：挖掘机 1 号（作业）停机检修', op)
    logBroadcast('alarm', 'machine', RISK_TEXT.machine, op)
  }
  refreshDerivedNotes()
  reconcileWorkers()
}

function finishFire(operator, auto) {
  clearBucket(runtime.fireTimers)
  runtime.risks.fire = false
  runtime.notes.fire = ''
  for (const key of [...runtime.autoMeasures]) {
    if (MEASURE_KEYS.includes(key)) {
      runtime.measures[key] = false
      runtime.autoMeasures.delete(key)
    }
  }
  refreshDerivedNotes()
  reconcileWorkers()
  logRiskEvent(
    'fire',
    'resolve',
    auto ? '余烟散尽，火情自动解除，人员返岗' : '管理员解除火情',
    auto ? SYSTEM_USER : operatorOf(operator)
  )
  return true
}

function deactivateRisk(kind, operator) {
  const op = operatorOf(operator)
  if (kind === 'fire') {
    finishFire(op, false)
  } else if (kind === 'power') {
    runtime.risks.power = false
    logRiskEvent('power', 'resolve', '管理员解除断电风险，恢复供电', op)
    refreshDerivedNotes()
    reconcileWorkers()
  } else if (kind === 'machine') {
    runtime.risks.machine = false
    runtime.notes.machine = ''
    logRiskEvent('machine', 'resolve', '管理员解除机械故障，设备恢复作业', op)
    refreshDerivedNotes()
    reconcileWorkers()
  }
}

export function toggleRisk(kind, operator) {
  if (!RISK_KEYS.includes(kind)) throw new HttpError(400, '未知的风险类型')
  const op = operatorOf(operator)
  if (runtime.risks[kind]) {
    deactivateRisk(kind, op)
    addAudit(op, '解除风险', `解除${RISK_LABELS[kind]}风险`)
    broadcastState()
    return false
  }
  activateRisk(kind, op)
  addAudit(op, '触发风险', `触发${RISK_LABELS[kind]}风险`)
  broadcastState()
  return true
}

export function toggleMeasure(key, operator) {
  if (!MEASURE_KEYS.includes(key)) throw new HttpError(400, '未知的处置措施')
  const op = operatorOf(operator)
  const next = !runtime.measures[key]
  setMeasureInternal(key, next, { auto: false, operator: op })
  addAudit(op, next ? '启用处置' : '关闭处置', `${next ? '启用' : '关闭'}处置措施：${MEASURE_LABELS[key]}`)
  broadcastState()
  return next
}

export function clearAllRisks(operator) {
  const op = operatorOf(operator)
  clearBucket(runtime.fireTimers)
  const activeRisks = RISK_KEYS.filter((k) => runtime.risks[k])
  for (const kind of activeRisks) {
    runtime.risks[kind] = false
    logRiskEvent(kind, 'resolve', '管理员解除全部风险', op)
  }
  runtime.risks = { fire: false, power: false, machine: false }
  runtime.measures = { plan: false, evac: false, cordon: false, spray: false, powercut: false }
  runtime.autoMeasures.clear()
  runtime.notes = { fire: '', power: '', machine: '', measures: '' }
  logRiskEvent('all', 'clear', '管理员解除全部风险与处置措施', op)
  reconcileWorkers()
  addAudit(op, '全部解除', '解除全部风险与处置措施，现场恢复待命')
  broadcastState()
}

/* ------------------------------ 广播 / 进度 ------------------------------ */
export function sendBroadcast(text, operator) {
  const clean = String(text || '').trim()
  if (!clean) throw new HttpError(400, '广播内容不能为空')
  if (clean.length > 200) throw new HttpError(400, '广播内容请控制在 200 字以内')
  const op = operatorOf(operator)
  const ts = nowIso()
  const info = db.prepare(
    'INSERT INTO broadcast_logs (ts, kind, risk_type, text, operator_id, operator_name) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(ts, 'notice', null, clean, op.id, op.displayName)
  addAudit(op, '发送广播', clean.slice(0, 80))
  const payload = {
    id: Number(info.lastInsertRowid),
    ts,
    kind: 'notice',
    riskType: null,
    text: clean,
    operatorName: op.displayName,
  }
  runtime.io?.emit('broadcast:notice', payload)
  return payload
}

export function getProgress() {
  const p = db.prepare('SELECT * FROM progress WHERE id = 1').get()
  const rows = db.prepare('SELECT * FROM buildings ORDER BY sort_order').all()
  const floorsDone = rows.reduce((s, r) => s + r.floors_done, 0)
  const floorsTotal = rows.reduce((s, r) => s + r.floors_total, 0)
  return {
    overall: p?.overall ?? 0,
    floorsDone,
    floorsTotal,
    planDays: p?.plan_days ?? 273,
    daysDone: p?.days_done ?? 0,
    node: p?.node ?? '',
    updatedAt: p?.updated_at ?? '',
    updatedBy: p?.updated_by ?? '',
    buildings: rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      sub: r.stage,
      stage: r.stage,
      pct: r.pct,
      floorsDone: r.floors_done,
      floorsTotal: r.floors_total,
      color: r.color,
    })),
  }
}

function intInRange(value, min, max, label) {
  const n = Number(value)
  if (!Number.isFinite(n) || !Number.isInteger(n)) throw new HttpError(400, `${label}必须是整数`)
  if (n < min || n > max) throw new HttpError(400, `${label}需在 ${min}~${max} 之间`)
  return n
}

export function updateProgress(payload, operator) {
  const op = operatorOf(operator)
  const current = getProgress()
  const node = String(payload.node ?? current.node).trim()
  if (!node) throw new HttpError(400, '当前施工节点不能为空')
  if (node.length > 120) throw new HttpError(400, '当前施工节点请控制在 120 字以内')
  const planDays = intInRange(payload.planDays ?? current.planDays, 1, 999, '计划工期')
  const daysDone = intInRange(payload.daysDone ?? current.daysDone, 0, planDays, '已完成天数')

  const incoming = Array.isArray(payload.buildings) ? payload.buildings : []
  const rows = db.prepare('SELECT * FROM buildings ORDER BY sort_order').all()
  const updates = []
  for (const row of rows) {
    const patch = incoming.find((b) => Number(b.id) === row.id) || {}
    const floorsDone = intInRange(patch.floorsDone ?? row.floors_done, 0, row.floors_total, `${row.name} 已完成层数`)
    const stage = String(patch.stage ?? row.stage).trim()
    if (!stage) throw new HttpError(400, `${row.name} 的阶段说明不能为空`)
    if (stage.length > 60) throw new HttpError(400, `${row.name} 阶段说明请控制在 60 字以内`)
    const pct = row.floors_total > 0 ? Math.round((floorsDone / row.floors_total) * 100) : 0
    updates.push({ id: row.id, floorsDone, pct, stage })
  }
  const totalDone = updates.reduce((s, u) => s + u.floorsDone, 0)
  const floorsTotal = rows.reduce((s, r) => s + r.floors_total, 0)
  const overall = floorsTotal > 0 ? Math.floor((totalDone / floorsTotal) * 100) : 0
  const now = nowIso()

  const updB = db.prepare('UPDATE buildings SET floors_done = ?, pct = ?, stage = ? WHERE id = ?')
  for (const u of updates) updB.run(u.floorsDone, u.pct, u.stage, u.id)
  db.prepare(
    'UPDATE progress SET overall = ?, plan_days = ?, days_done = ?, node = ?, updated_at = ?, updated_by = ? WHERE id = 1'
  ).run(overall, planDays, daysDone, node, now, op.displayName)

  addAudit(op, '施工进度维护', `整体进度 ${overall}%（主体结构 ${totalDone}/${floorsTotal} 层）· 已完成 ${daysDone}/${planDays} 天`)
  broadcastState()
  return getProgress()
}

/* ------------------------------ 查询快照 ------------------------------ */
function mapProject() {
  const p = db.prepare('SELECT * FROM project_profile WHERE id = 1').get()
  if (!p) return null
  return {
    name: p.name,
    shortName: p.short_name,
    address: p.address,
    contractor: p.contractor,
    supervisor: p.supervisor,
    manager: p.manager,
    startDate: p.start_date,
    plannedDays: p.planned_days,
    status: p.status,
    description: p.description,
    updatedAt: p.updated_at,
  }
}

function getTelemetryLatest() {
  const r = db.prepare('SELECT * FROM telemetry ORDER BY id DESC LIMIT 1').get()
  if (!r) return null
  return {
    ts: r.ts,
    tempC: r.temp_c,
    humidity: r.humidity,
    pm25: r.pm25,
    noiseDb: r.noise_db,
    windMs: r.wind_ms,
    powerKw: r.power_kw,
    workersOnsite: r.workers_onsite,
    source: r.source,
  }
}

export function getTelemetrySeries(hours = 24) {
  const n = Math.max(1, Math.min(168, Number(hours) || 24))
  const cutoff = new Date(Date.now() - n * 3600 * 1000).toISOString()
  const rows = db.prepare('SELECT * FROM telemetry WHERE ts >= ? ORDER BY ts').all(cutoff)
  return rows.map((r) => ({
    ts: r.ts,
    tempC: r.temp_c,
    humidity: r.humidity,
    pm25: r.pm25,
    noiseDb: r.noise_db,
    windMs: r.wind_ms,
    powerKw: r.power_kw,
    workersOnsite: r.workers_onsite,
  }))
}

function getPeopleSummary() {
  const rows = db.prepare('SELECT * FROM workers ORDER BY id').all()
  const summary = { total: rows.length, working: 0, evacuating: 0, safe: 0, returning: 0, zones: [] }
  const zoneMap = new Map()
  for (const w of rows) {
    if (w.status === '在岗') summary.working += 1
    else if (w.status === '撤离中') summary.evacuating += 1
    else if (w.status === '已撤离') summary.safe += 1
    else if (w.status === '返岗中') summary.returning += 1
    if (!zoneMap.has(w.zone_key)) {
      zoneMap.set(w.zone_key, {
        key: w.zone_key, label: w.zone_label, total: 0, working: 0, evacuating: 0, safe: 0, returning: 0,
      })
    }
    const z = zoneMap.get(w.zone_key)
    z.total += 1
    if (w.status === '在岗') z.working += 1
    else if (w.status === '撤离中') z.evacuating += 1
    else if (w.status === '已撤离') z.safe += 1
    else if (w.status === '返岗中') z.returning += 1
  }
  summary.zones = [...zoneMap.values()]
  summary.workers = rows.map((w) => ({
    id: w.id, name: w.name, crew: w.crew, role: w.role, zoneKey: w.zone_key, zoneLabel: w.zone_label, status: w.status,
  }))
  return summary
}

export function getSnapshot() {
  const devices = db.prepare('SELECT * FROM devices ORDER BY category, code').all()
  return {
    version: runtime.version,
    serverTime: nowIso(),
    project: mapProject(),
    progress: getProgress(),
    risk: {
      risks: { ...runtime.risks },
      measures: { ...runtime.measures },
      notes: { ...runtime.notes },
      autoMeasures: [...runtime.autoMeasures],
    },
    people: getPeopleSummary(),
    devices: devices.map((d) => ({
      code: d.code, name: d.name, category: d.category, zone: d.zone, status: d.status, detail: d.detail, updatedAt: d.updated_at,
    })),
    telemetryLatest: getTelemetryLatest(),
    simulatorRunning: runtime.simulatorRunning,
  }
}

/* ------------------------------ 仿真数据 ------------------------------ */
export function setSimulatorRunning(running, operator) {
  runtime.simulatorRunning = !!running
  setSetting('simulator_running', runtime.simulatorRunning ? '1' : '0')
  addAudit(operatorOf(operator), '仿真数据', runtime.simulatorRunning ? '开启实时仿真数据' : '暂停实时仿真数据')
  broadcastState()
  return runtime.simulatorRunning
}

const ALARM_RULES = [
  { metric: 'pm25', col: 'pm25', unit: 'μg/m³', threshold: 85, level: '提示', message: 'PM2.5 浓度偏高，建议开启围挡喷淋', zone: '大门口' },
  { metric: 'noise_db', col: 'noise_db', unit: 'dB', threshold: 78, level: '提示', message: '施工噪声超过 78 dB，注意控制产生噪声的作业', zone: '材料堆场' },
  { metric: 'wind_ms', col: 'wind_ms', unit: 'm/s', threshold: 10.8, level: '重要', message: '风速达到 6 级，塔吊应停止吊装作业', zone: '塔吊作业区' },
  { metric: 'power_kw', col: 'power_kw', unit: 'kW', threshold: 260, level: '提示', message: '临时用电负荷偏高，请检查大功率设备', zone: '全场地' },
]

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v))
}

function round1(v) {
  return Math.round(v * 10) / 10
}

function workFactorNow() {
  const d = new Date()
  const h = d.getHours() + d.getMinutes() / 60
  if (h >= 7 && h < 11.5) return 1
  if (h >= 11.5 && h < 13) return 0.55
  if (h >= 13 && h < 18) return 1
  if (h >= 18 && h < 20) return 0.35
  return 0.08
}

function simulateReading() {
  const last = db.prepare('SELECT * FROM telemetry ORDER BY id DESC LIMIT 1').get()
  const work = workFactorNow()
  const h = new Date().getHours() + new Date().getMinutes() / 60
  const jitter = (scale) => (Math.random() - 0.5) * scale
  const targetTemp = 9 + 5 * Math.sin(((h - 8) / 24) * Math.PI * 2)
  const temp = round1(clamp((last?.temp_c ?? targetTemp) * 0.7 + targetTemp * 0.3 + jitter(0.5), 2, 18))
  const humidity = Math.round(clamp((last?.humidity ?? 65) * 0.8 + (68 - (temp - 9) * 2.2) * 0.2 + jitter(3), 44, 88))
  const pmTarget = 34 + work * 23
  const pm25 = round1(clamp((last?.pm25 ?? pmTarget) * 0.85 + pmTarget * 0.15 + jitter(2.6), 18, 110))
  const noiseTarget = 53 + work * 18
  const noise = round1(clamp((last?.noise_db ?? noiseTarget) * 0.85 + noiseTarget * 0.15 + jitter(2.4), 42, 88))
  const windTarget = 2.6 + Math.sin(Date.now() / 90000) * 1.4
  const wind = round1(clamp((last?.wind_ms ?? windTarget) * 0.86 + windTarget * 0.14 + jitter(0.9), 0.4, 13))
  const powerTarget = 70 + work * 150
  const power = Math.round(clamp((last?.power_kw ?? powerTarget) * 0.8 + powerTarget * 0.2 + jitter(14), 45, 280))
  const onsite = db.prepare("SELECT COUNT(*) AS n FROM workers WHERE status = '在岗'").get().n
  const ts = nowIso()
  const info = db.prepare(
    `INSERT INTO telemetry (ts, temp_c, humidity, pm25, noise_db, wind_ms, power_kw, workers_onsite, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sim')`
  ).run(ts, temp, humidity, pm25, noise, wind, power, onsite)
  const reading = {
    id: Number(info.lastInsertRowid),
    ts, tempC: temp, humidity, pm25, noiseDb: noise, windMs: wind, powerKw: power, workersOnsite: onsite, source: 'sim',
  }
  const values = { pm25, noise_db: noise, wind_ms: wind, power_kw: power }
  let alarm = null
  for (const rule of ALARM_RULES) {
    const value = values[rule.col]
    if (value < rule.threshold) continue
    const recent = db.prepare(
      'SELECT id FROM alarm_records WHERE metric = ? AND ts >= ? LIMIT 1'
    ).get(rule.metric, new Date(Date.now() - 10 * 60000).toISOString())
    if (recent) continue
    const aInfo = db.prepare(
      `INSERT INTO alarm_records (ts, metric, value, unit, level, threshold, message, zone, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open')`
    ).run(ts, rule.metric, value, rule.unit, rule.level, rule.threshold, rule.message, rule.zone)
    alarm = {
      id: Number(aInfo.lastInsertRowid), ts, metric: rule.metric, value, unit: rule.unit,
      level: rule.level, threshold: rule.threshold, message: rule.message, zone: rule.zone,
      status: 'open', handledBy: null, handledAt: null, note: null,
    }
    break
  }
  return { reading, alarm }
}

function startSimulator() {
  if (runtime.simTimer) clearInterval(runtime.simTimer)
  runtime.simTimer = setInterval(() => {
    if (!runtime.simulatorRunning || !runtime.io) return
    try {
      const payload = simulateReading()
      runtime.io.emit('telemetry:new', payload)
    } catch (err) {
      console.error('[simulator]', err)
    }
  }, 5000)
}

export function markAlarmHandled(id, operator, note = '') {
  const op = operatorOf(operator)
  const row = db.prepare('SELECT * FROM alarm_records WHERE id = ?').get(Number(id))
  if (!row) throw new HttpError(404, '告警记录不存在')
  if (row.status === 'handled') return row
  const ts = nowIso()
  const text = String(note || '').trim().slice(0, 100) || '已现场核实并处置'
  db.prepare(
    "UPDATE alarm_records SET status = 'handled', handled_by = ?, handled_at = ?, note = ? WHERE id = ?"
  ).run(op.displayName, ts, text, row.id)
  addAudit(op, '处置告警', `处置 ${row.message}（实测 ${row.value}${row.unit}）`)
  runtime.io?.emit('alarm:handled', { id: row.id, status: 'handled', handledBy: op.displayName, handledAt: ts, note: text })
  return db.prepare('SELECT * FROM alarm_records WHERE id = ?').get(row.id)
}
