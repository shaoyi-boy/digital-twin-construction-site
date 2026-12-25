// 工地数字孪生管理后台：原生 JS 单页应用
// 数据全部来自后端 SQLite 与 WebSocket，管理员操作实时同步到所有在线前端
import { io } from 'socket.io-client'
import { apiUrl, resolveApiBase, getApiBase } from '../src/auth/session.js'

const $ = (sel, root = document) => root.querySelector(sel)
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]
const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))

const pad = (n) => String(n).padStart(2, '0')
const fmtTime = (iso) => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso)
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
const fmtFullTime = (iso) => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
const fmtClock = (iso) => {
  if (!iso) return '--:--:--'
  const d = new Date(iso)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
const fmtMonthCN = (d) => `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`
const fmtProjectPeriod = (startDate, plannedDays) => {
  if (!startDate) return '—'
  const start = new Date(startDate)
  if (Number.isNaN(start.getTime())) return String(startDate)
  const end = new Date(start)
  end.setDate(end.getDate() + (Number(plannedDays) || 0))
  return `${fmtMonthCN(start)} — ${fmtMonthCN(end)}`
}

const RISK_KEYS = ['fire', 'power', 'machine']
const RISK_LABELS = { fire: '失火', power: '断电', machine: '机械故障' }
const RISK_DESC = {
  fire: '仓库区域起火，并按下风向材料堆场、塔吊区、主体结构蔓延；自动展开预案、疏散、警戒、灭火与断电。',
  power: '现场供电中断，路灯按东→南→西→北逐排熄灭并启用应急照明，人员撤离至集合点。',
  machine: '挖掘机 1 号（作业）停机检修，材料堆场作业区布设警戒，无关人员远离。',
}
const MEASURES = [
  { key: 'plan', label: '启动应急预案' },
  { key: 'evac', label: '广播疏散' },
  { key: 'cordon', label: '警戒隔离' },
  { key: 'spray', label: '消防灭火' },
  { key: 'powercut', label: '切断电源' },
]
const ACTION_LABELS = {
  trigger: '触发风险',
  measure: '处置措施',
  extinguish: '明火扑灭',
  resolve: '解除风险',
  clear: '全部解除',
}
const BROADCAST_KIND_LABELS = {
  alarm: '警报播报',
  measure: '处置播报',
  fire_out: '火情提示',
  notice: '通知广播',
}
const PRESETS = [
  { label: '班前安全提醒', text: '今日班前会提醒：请各班组检查安全帽、安全带佩戴情况，规范使用临边防护。' },
  { label: '大风停止吊装', text: '现场风力较大，请塔吊班组严格按照吊装方案作业，六级以上大风立即停止吊装。' },
  { label: '消防通道保畅', text: '请各班组将施工废料分类堆放至指定区域，保持消防通道和安全出口畅通。' },
  { label: '吊装作业警戒', text: '即将进行材料吊装作业，请无关人员远离塔吊回转半径范围，注意避让。' },
  { label: '防暑降温提示', text: '今日气温较高，请各班组注意防暑降温，合理安排作业时间，及时补充水分。' },
]
const METRIC_META = {
  tempC: { label: '温度', unit: '℃', color: '#f0a83c' },
  humidity: { label: '湿度', unit: '%', color: '#8fb6cf' },
  pm25: { label: 'PM2.5', unit: 'μg/m³', color: '#4fd8c4', threshold: 85 },
  noiseDb: { label: '施工噪声', unit: 'dB', color: '#ffd166', threshold: 78 },
  windMs: { label: '风速', unit: 'm/s', color: '#9bc7e0', threshold: 10.8 },
  powerKw: { label: '用电负荷', unit: 'kW', color: '#e08a5a', threshold: 260 },
}
const METRIC_ORDER = ['tempC', 'humidity', 'pm25', 'noiseDb', 'windMs', 'powerKw']

const app = {
  me: null,
  snapshot: null,
  lastVersion: -1,
  presence: { total: 0, admins: 0, users: 0 },
  connected: false,
  page: 'overview',
  socket: null,
  logs: { risk: [], broadcast: [], audit: [] },
  recordsTab: 'risk',
  alarms: [],
  users: [],
  telemetrySeries: [],
  telemetryHours: 24,
  telemetryMetric: 'pm25',
  progressDirty: false,
  projectShort: '杭州绿地',
}

/* ------------------------------ 通用请求 / 提示 ------------------------------ */
async function api(url, { method = 'GET', body } = {}) {
  let res
  try {
    res = await fetch(apiUrl(url), {
      method,
      credentials: 'include',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new Error('无法连接后端服务，请确认后端已启动')
  }
  let data = null
  try { data = await res.json() } catch {}
  if (res.status === 401) {
    location.replace('/login.html')
    throw new Error('登录已过期')
  }
  if (!res.ok) throw new Error(data?.error || `请求失败（${res.status}）`)
  return data
}

function toast(message, type = 'ok') {
  const root = $('#toast-root')
  if (!root) return
  const el = document.createElement('div')
  el.className = `toast ${type === 'error' ? 'error' : ''}`
  el.textContent = message
  root.appendChild(el)
  setTimeout(() => el.remove(), 3200)
}

function showModal(html) {
  const root = $('#modal-root')
  root.innerHTML = `<div class="modal-mask"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`
  root.hidden = false
  const mask = $('.modal-mask', root)
  mask.addEventListener('mousedown', (e) => { if (e.target === mask) closeModal() })
  return $('.modal', root)
}

function closeModal() {
  const root = $('#modal-root')
  if (!root) return
  root.hidden = true
  root.innerHTML = ''
}

function confirmAction({ title, message, confirmText = '确认', danger = false }) {
  return new Promise((resolve) => {
    const modal = showModal(`
      <header class="modal-head"><h3>${esc(title)}</h3></header>
      <div class="modal-body"><p>${esc(message)}</p></div>
      <footer class="modal-foot">
        <button type="button" class="btn ghost" data-act="cancel">取消</button>
        <button type="button" class="btn ${danger ? 'danger' : 'primary'}" data-act="ok">${esc(confirmText)}</button>
      </footer>`)
    modal.querySelector('[data-act="cancel"]').addEventListener('click', () => { closeModal(); resolve(false) })
    modal.querySelector('[data-act="ok"]').addEventListener('click', () => { closeModal(); resolve(true) })
  })
}

/* ------------------------------ 顶部栏 / 状态同步 ------------------------------ */
function updateTopbar() {
  const me = app.me
  if (me) {
    $('#me-name').textContent = me.displayName || me.username
    $('#me-role').textContent = me.role === 'admin' ? '管理员' : '普通用户'
  }
  const p = app.presence
  $('#presence-pill').textContent = `在线终端 ${p.total}（管理 ${p.admins} / 用户 ${p.users}）`
  if (app.snapshot?.project?.name) {
    const name = app.snapshot.project.shortName || app.snapshot.project.name
    app.projectShort = name
    $('#side-project').textContent = app.snapshot.project.name
    const page = PAGES[app.page]
    if (page) $('#crumb').textContent = `${name} / ${page.title}`
  }
}

function setConnState(ok) {
  app.connected = ok
  const pill = $('#conn-pill')
  if (!pill) return
  pill.dataset.state = ok ? 'ok' : 'bad'
  pill.textContent = ok ? '实时连接' : '连接断开'
}

function receiveState(snapshot, fromSocket = false) {
  if (!snapshot || typeof snapshot.version !== 'number') return
  if (snapshot.version < app.lastVersion) return
  app.snapshot = snapshot
  app.lastVersion = snapshot.version
  updateTopbar()
  const page = PAGES[app.page]
  page?.update?.()
  if (fromSocket && app.page === 'records') scheduleReloadLogs()
}

function connectSocket() {
  const socket = io(getApiBase() || undefined, { path: '/socket.io', withCredentials: true })
  app.socket = socket
  socket.on('connect', () => setConnState(true))
  socket.on('disconnect', () => setConnState(false))
  socket.on('connect_error', () => setConnState(false))
  socket.on('site:state', (snap) => receiveState(snap, true))
  socket.on('presence', (p) => {
    app.presence = p || { total: 0, admins: 0, users: 0 }
    updateTopbar()
    const page = PAGES[app.page]
    if (app.page === 'overview') page?.update?.()
    if (app.page === 'progress') {
      const onlineEl = $('#sync-online')
      if (onlineEl) onlineEl.textContent = `${app.presence.total} 台（管理 ${app.presence.admins} / 用户 ${app.presence.users}）`
    }
  })
  socket.on('telemetry:new', ({ reading, alarm }) => onTelemetryTick(reading, alarm))
  socket.on('alarm:handled', (alarm) => {
    app.alarms = app.alarms.map((a) => (a.id === alarm.id ? { ...a, ...alarm } : a))
    if (app.page === 'people') renderAlarmTable()
    if (app.page === 'overview') renderOverview()
  })
  socket.on('broadcast:notice', (payload) => {
    if (!payload?.text) return
    if (app.page === 'risk') loadRiskLogs()
  })
}

/* ------------------------------ 页面框架 ------------------------------ */
const PAGES = {
  overview: { title: '现场总览', render: renderOverview, update: renderOverview, enter: loadOverviewData },
  risk: { title: '风险与广播', render: renderRisk, update: updateRisk, enter: loadRiskLogs },
  progress: { title: '施工进度', render: renderProgress, update: updateProgressPage },
  people: { title: '人员与设备', render: renderPeople, update: updatePeoplePage, enter: loadPeopleData },
  records: { title: '事件记录', render: renderRecords, update: () => { if (app.page === 'records') renderRecordsTable() }, enter: loadRecords },
  accounts: { title: '账号管理', render: renderAccounts, enter: loadUsers },
}

function go(page) {
  if (!PAGES[page]) return
  app.page = page
  $$('#side-nav .nav-item').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.page === page))
  const def = PAGES[page]
  $('#page-title').textContent = def.title
  $('#crumb').textContent = `${app.projectShort} / ${def.title}`
  $('#content').scrollTop = 0
  if (!app.snapshot && page !== 'accounts') {
    $('#content').innerHTML = '<div class="loading-line">正在加载现场数据…</div>'
    return
  }
  def.render()
  def.enter?.().catch((err) => toast(err.message || '数据加载失败', 'error'))
}

/* ============================================================
   页面 01：现场总览
   ============================================================ */
async function loadOverviewData() {
  try {
    const [riskRes, bcastRes, alarmRes] = await Promise.all([
      api('/api/admin/logs/risk?limit=8'),
      api('/api/admin/logs/broadcast?limit=6'),
      api('/api/admin/alarms?limit=6'),
    ])
    app.logs.risk = riskRes.logs
    app.logs.broadcast = bcastRes.logs
    app.alarms = alarmRes.alarms
    if (app.page === 'overview') renderOverview()
  } catch (err) {
    toast(err.message || '加载总览数据失败', 'error')
  }
}

function renderOverview() {
  if (app.page !== 'overview') return
  const snap = app.snapshot
  if (!snap) return
  const p = snap.project || {}
  const prog = snap.progress
  const people = snap.people
  const risk = snap.risk
  const t = snap.telemetryLatest || {}
  const activeRisks = RISK_KEYS.filter((k) => risk.risks[k])
  const activeMeasures = MEASURES.filter((m) => risk.measures[m.key])
  const riskValue = activeRisks.length === 0
    ? '正常'
    : activeRisks.length === 1
      ? RISK_LABELS[activeRisks[0]]
      : `${RISK_LABELS[activeRisks[0]]}等 ${activeRisks.length} 项`
  const riskSub = activeMeasures.length
    ? `处置：${activeMeasures.map((m) => m.label).join(' / ')}`
    : activeRisks.length
      ? '已触发，等待自动处置展开'
      : '当前无风险，工地运行正常'

  const riskLogs = app.logs.risk.slice(0, 6)
  const alarms = app.alarms.slice(0, 5)

  $('#content').innerHTML = `
    <div class="overview-main">
      <section class="panel project-panel">
        <header class="panel-head">
          <div><p class="panel-kicker">PROJECT PROFILE</p><h3 class="panel-title">项目概况</h3></div>
          <span class="badge accent">${esc(p.status || '施工中')}</span>
        </header>
        <div class="project-name">${esc(p.name || '—')}</div>
        <div class="project-addr">${esc(p.address || '')}</div>
        <div class="kv-list">
          <div class="kv-row"><span>施工总包</span><b>${esc(p.contractor || '—')}</b></div>
          <div class="kv-row"><span>监理单位</span><b>${esc(p.supervisor || '—')}</b></div>
          <div class="kv-row"><span>项目负责人</span><b>${esc(p.manager || '—')}</b></div>
          <div class="kv-row"><span>项目工期</span><b>${esc(fmtProjectPeriod(p.startDate, p.plannedDays))}</b></div>
        </div>
        <p class="project-desc">${esc(p.description || '')}</p>
      </section>

      <div class="overview-stats">
        <div class="stat-card is-focus">
          <div class="stat-label"><span>整体施工进度</span><span class="badge accent">实时同步大屏</span></div>
          <div class="stat-value">${prog.overall}<small>%</small></div>
          <div class="bar"><i style="width:${Math.min(100, Math.max(0, prog.overall))}%"></i></div>
          <div class="stat-sub">主体结构 ${prog.floorsDone} / ${prog.floorsTotal} 层 · 已施工 ${prog.daysDone} / ${prog.planDays} 天</div>
          <div class="stat-foot"><button type="button" class="link-btn" data-goto="progress">进入进度维护 →</button></div>
        </div>

        <div class="stat-card">
          <div class="stat-label"><span>当前风险状态</span><span class="badge ${activeRisks.length ? 'danger' : 'ok'}">${activeRisks.length ? '应急中' : '运行正常'}</span></div>
          <div class="stat-value ${activeRisks.length ? 'danger' : 'ok'}">${esc(riskValue)}</div>
          <div class="stat-sub">${esc(riskSub)}</div>
          <div class="stat-foot"><button type="button" class="link-btn" data-goto="risk">进入风险与广播 →</button></div>
        </div>

        <div class="stat-card">
          <div class="stat-label"><span>现场作业人员</span><span class="badge">${people.total} 人</span></div>
          <div class="stat-value">${people.working}<small>/ ${people.total} 在岗</small></div>
          <div class="stat-sub">撤离中 ${people.evacuating} · 已撤离 ${people.safe} · 返岗中 ${people.returning}</div>
          <div class="stat-foot"><button type="button" class="link-btn" data-goto="people">查看人员分布 →</button></div>
        </div>

        <div class="stat-card">
          <div class="stat-label"><span>环境监测</span><span class="tag">仿真数据</span></div>
          <div class="stat-value">${t.pm25 ?? '—'}<small>μg/m³ PM2.5</small></div>
          <div class="stat-sub">噪声 ${t.noiseDb ?? '—'} dB · 风速 ${t.windMs ?? '—'} m/s · ${t.tempC ?? '—'} ℃ / 湿度 ${t.humidity ?? '—'}%</div>
          <div class="stat-foot"><span class="dim" style="font-size:11px">采样时间 ${fmtTime(t.ts)}</span></div>
        </div>
      </div>
    </div>

    <div class="grid-2">
      <section class="panel">
        <header class="panel-head">
          <div><p class="panel-kicker">RECENT RISK EVENTS</p><h3 class="panel-title">最近风险事件</h3></div>
          <button type="button" class="link-btn" data-goto="records">查看全部 →</button>
        </header>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>时间</th><th>风险</th><th>动作</th><th>详情</th></tr></thead>
            <tbody>
              ${riskLogs.length ? riskLogs.map((l) => `
                <tr>
                  <td class="time">${fmtTime(l.ts)}</td>
                  <td>${esc(l.riskType === 'all' ? '全部' : RISK_LABELS[l.riskType] || l.riskType)}</td>
                  <td>${esc(ACTION_LABELS[l.action] || l.action)}</td>
                  <td class="wrap">${esc(l.detail)}</td>
                </tr>`).join('') : '<tr><td colspan="4" class="empty-cell">暂无风险事件记录</td></tr>'}
            </tbody>
          </table>
        </div>
        <p class="hint-line">最近广播：${app.logs.broadcast[0] ? `${fmtTime(app.logs.broadcast[0].ts)} ${esc(app.logs.broadcast[0].text.slice(0, 46))}${app.logs.broadcast[0].text.length > 46 ? '…' : ''}` : '暂无记录'}</p>
      </section>

      <section class="panel alarm-panel">
        <header class="panel-head">
          <div><p class="panel-kicker">ENVIRONMENT ALARMS</p><h3 class="panel-title">最新环境告警</h3></div>
          <span class="tag">阈值触发</span>
        </header>
        <div class="log-list">
          ${alarms.length ? alarms.map((a) => `
            <div class="log-item">
              <div class="log-top">
                <span class="badge ${a.status === 'open' ? 'danger' : 'ok'}">${a.status === 'open' ? '待处置' : '已处置'}</span>
                <span class="log-time">${fmtTime(a.ts)}</span>
              </div>
              <div class="log-text">${esc(a.message)}（实测 ${a.value}${esc(a.unit)} / 阈值 ${a.threshold}${esc(a.unit)}）</div>
              <div class="log-meta">${esc(a.zone)}${a.status === 'handled' ? ` · ${esc(a.handledBy || '')} ${a.note ? '· ' + esc(a.note) : ''}` : ''}</div>
            </div>`).join('') : '<div class="empty-line">近期无环境告警</div>'}
        </div>
      </section>
    </div>`
}

/* ============================================================
   页面 02：风险与广播
   ============================================================ */
function renderRisk() {
  if (app.page !== 'risk') return
  $('#content').innerHTML = `
    <div class="risk-layout">
      <div class="risk-col">
        <section class="panel">
          <header class="panel-head">
            <div><p class="panel-kicker">RISK CONTROL</p><h3 class="panel-title">风险触发与处置</h3></div>
            <button type="button" class="btn danger" id="btn-risk-clear">全部解除</button>
          </header>
          <div class="risk-grid">
            ${RISK_KEYS.map((k) => `
              <button type="button" class="risk-tile" data-risk="${k}">
                <span class="risk-top"><span class="risk-dot"></span><span class="risk-name">${RISK_LABELS[k]}</span><span class="risk-state">未触发</span></span>
                <p>${esc(RISK_DESC[k])}</p>
              </button>`).join('')}
          </div>
          <div class="panel-sub"><span>处置措施</span><em>随风险自动展开，也可手动开关</em></div>
          <div class="measure-grid">
            ${MEASURES.map((m) => `<button type="button" class="measure-btn" data-measure="${m.key}"><span class="m-dot"></span>${m.label}</button>`).join('')}
          </div>
          <div class="note-box" id="risk-note"></div>
          <p class="hint-line">管理员触发风险后，所有在线前端会同步进入对应场景并启动应急广播，同时写入风险事件与广播记录。普通用户在前端的本地操作只影响自己的画面，不会改变现场全局状态。</p>
        </section>

        <section class="panel risk-events-panel">
          <header class="panel-head">
            <div><p class="panel-kicker">LIVE RISK EVENTS</p><h3 class="panel-title">最近风险事件</h3></div>
            <span class="tag">操作实时写入数据库</span>
          </header>
          <div id="risk-events-list"></div>
        </section>
      </div>

      <section class="panel bcast-panel">
        <header class="panel-head">
          <div><p class="panel-kicker">EMERGENCY BROADCAST</p><h3 class="panel-title">应急广播</h3></div>
          <span class="tag">同步所有在线前端</span>
        </header>
        <div class="bcast-presets">
          ${PRESETS.map((p, i) => `<button type="button" class="preset-chip" data-preset="${i}">${esc(p.label)}</button>`).join('')}
        </div>
        <textarea class="bcast-input" id="bcast-text" maxlength="200" placeholder="输入现场播报内容（200 字以内）"></textarea>
        <div class="bcast-foot">
          <span id="bcast-count">0 / 200</span>
          <button type="button" class="btn primary" id="bcast-send">发送广播</button>
        </div>
        <div class="panel-sub"><span>最近广播记录</span><button type="button" class="link-btn" data-goto="records">查看全部 →</button></div>
        <div class="log-list" id="bcast-recent"></div>
      </section>
    </div>`

  const content = $('#content')

  // 风险触发 / 解除
  $$('[data-risk]', content).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const kind = btn.dataset.risk
      const active = !!app.snapshot?.risk?.risks?.[kind]
      const label = RISK_LABELS[kind]
      const ok = await confirmAction({
        title: active ? `解除「${label}」风险？` : `触发「${label}」风险？`,
        message: active
          ? `解除后，所有在线前端将退出${label}场景并同步更新处置状态。`
          : `将向所有在线前端同步${label}场景，并自动展开处置与应急广播，操作会写入数据库。`,
        confirmText: active ? '确认解除' : `触发${label}`,
        danger: true,
      })
      if (!ok) return
      try {
        const res = await api('/api/admin/risk/toggle', { method: 'POST', body: { kind } })
        receiveState(res.state)
        toast(active ? `已解除${label}风险` : `已触发${label}风险，正在同步到在线前端`)
        await loadRiskLogs()
      } catch (err) {
        toast(err.message || '操作失败', 'error')
      }
    })
  })

  // 处置措施开关
  $$('[data-measure]', content).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const key = btn.dataset.measure
      const label = MEASURES.find((m) => m.key === key)?.label || key
      try {
        const res = await api('/api/admin/measure/toggle', { method: 'POST', body: { key } })
        receiveState(res.state)
        toast(`${res.active ? '已启用' : '已关闭'}处置：${label}`)
        await loadRiskLogs()
      } catch (err) {
        toast(err.message || '操作失败', 'error')
      }
    })
  })

  // 全部解除
  $('#btn-risk-clear').addEventListener('click', async () => {
    const risk = app.snapshot?.risk
    const hasActive = risk && (RISK_KEYS.some((k) => risk.risks[k]) || MEASURES.some((m) => risk.measures[m.key]))
    if (!hasActive) {
      toast('当前没有需要解除的风险或处置措施')
      return
    }
    const ok = await confirmAction({
      title: '全部解除？',
      message: '将解除所有风险与处置措施，所有在线前端恢复待命状态，人员返回岗位。',
      confirmText: '全部解除',
      danger: true,
    })
    if (!ok) return
    try {
      const res = await api('/api/admin/risk/clear', { method: 'POST', body: {} })
      receiveState(res.state)
      toast('已解除全部风险与处置措施')
      await loadRiskLogs()
    } catch (err) {
      toast(err.message || '操作失败', 'error')
    }
  })

  // 广播模板
  const textarea = $('#bcast-text')
  const countEl = $('#bcast-count')
  const syncCount = () => { countEl.textContent = `${textarea.value.length} / 200` }
  $$('[data-preset]', content).forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = PRESETS[Number(btn.dataset.preset)]
      if (!preset) return
      textarea.value = preset.text
      syncCount()
      textarea.focus()
    })
  })
  textarea.addEventListener('input', syncCount)

  $('#bcast-send').addEventListener('click', async () => {
    const text = textarea.value.trim()
    if (!text) {
      toast('请输入广播内容', 'error')
      textarea.focus()
      return
    }
    const btn = $('#bcast-send')
    btn.disabled = true
    try {
      await api('/api/admin/broadcast', { method: 'POST', body: { text } })
      toast('广播已发送，在线前端将同步播报')
      textarea.value = ''
      syncCount()
      await loadRiskLogs()
    } catch (err) {
      toast(err.message || '发送失败', 'error')
    } finally {
      btn.disabled = false
    }
  })

  updateRisk()
}

async function loadRiskLogs() {
  try {
    const [riskRes, bcastRes] = await Promise.all([
      api('/api/admin/logs/risk?limit=30'),
      api('/api/admin/logs/broadcast?limit=20'),
    ])
    app.logs.risk = riskRes.logs
    app.logs.broadcast = bcastRes.logs
    if (app.page === 'risk') updateRiskLists()
  } catch (err) {
    toast(err.message || '加载记录失败', 'error')
  }
}

function updateRiskLists() {
  if (app.page !== 'risk') return
  const bcastBox = $('#bcast-recent')
  if (bcastBox) {
    const logs = app.logs.broadcast.slice(0, 5)
    bcastBox.innerHTML = logs.length
      ? logs.map((l) => `
        <div class="log-item">
          <div class="log-top">
            <span class="badge ${l.kind === 'notice' ? 'accent' : l.kind === 'alarm' ? 'danger' : 'ok'}">${esc(BROADCAST_KIND_LABELS[l.kind] || l.kind)}</span>
            <span class="log-time">${fmtTime(l.ts)}</span>
          </div>
          <div class="log-text">${esc(l.text)}</div>
          <div class="log-meta">播报人：${esc(l.operatorName)}</div>
        </div>`).join('')
      : '<div class="empty-line">暂无广播记录</div>'
  }
  const eventBox = $('#risk-events-list')
  if (eventBox) {
    const logs = app.logs.risk.slice(0, 5)
    eventBox.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>时间</th><th>风险</th><th>动作</th><th>详情</th><th>操作人</th></tr></thead>
          <tbody>
            ${logs.length ? logs.map((l) => `
              <tr>
                <td class="time">${fmtFullTime(l.ts)}</td>
                <td>${esc(l.riskType === 'all' ? '全部' : RISK_LABELS[l.riskType] || l.riskType)}</td>
                <td>${esc(ACTION_LABELS[l.action] || l.action)}</td>
                <td class="wrap">${esc(l.detail)}</td>
                <td>${esc(l.operatorName)}</td>
              </tr>`).join('') : '<tr><td colspan="5" class="empty-cell">暂无风险事件记录</td></tr>'}
          </tbody>
        </table>
      </div>`
  }
}

function updateRisk() {
  if (app.page !== 'risk') return
  const snap = app.snapshot
  if (!snap) return
  const risk = snap.risk
  const activeRisks = RISK_KEYS.filter((k) => risk.risks[k])
  $$('[data-risk]').forEach((btn) => {
    const key = btn.dataset.risk
    const active = !!risk.risks[key]
    btn.classList.toggle('is-active', active)
    const stateEl = $('.risk-state', btn)
    if (stateEl) stateEl.textContent = active ? '已触发 · 处置中' : '未触发'
  })
  $$('[data-measure]').forEach((btn) => {
    const key = btn.dataset.measure
    const active = !!risk.measures[key]
    btn.classList.toggle('is-active', active)
    btn.classList.toggle('is-auto', active && (risk.autoMeasures || []).includes(key))
  })
  const noteEl = $('#risk-note')
  if (noteEl) {
    const lines = []
    if (activeRisks.length) {
      lines.push(`<b>当前风险</b>：${activeRisks.map((k) => RISK_LABELS[k]).join('、')}`)
      if (risk.notes.fire) lines.push(esc(risk.notes.fire))
      if (risk.notes.power) lines.push(esc(risk.notes.power))
      if (risk.notes.machine) lines.push(esc(risk.notes.machine))
      if (risk.notes.measures) lines.push(esc(risk.notes.measures))
    } else {
      lines.push('<b>当前状态</b>：当前无风险，工地运行正常')
      if (risk.notes.measures) lines.push(esc(risk.notes.measures))
    }
    noteEl.innerHTML = lines.join('<br>')
    noteEl.classList.toggle('is-danger', activeRisks.length > 0)
  }
  updateRiskLists()
}

/* ============================================================
   页面 03：施工进度
   ============================================================ */
function renderProgress() {
  if (app.page !== 'progress') return
  const prog = app.snapshot?.progress
  if (!prog) return
  app.progressDirty = false
  $('#content').innerHTML = `
    <div class="progress-layout">
      <section class="panel">
        <header class="panel-head">
          <div><p class="panel-kicker">CONSTRUCTION PROGRESS</p><h3 class="panel-title">施工进度与楼栋维护</h3></div>
          <span class="tag">保存后同步现场大屏</span>
        </header>
        <div class="progress-overview">
          <div class="ov-main">
            <span class="ov-label">整体施工进度</span>
            <span class="ov-num" id="prog-overall">${prog.overall}%</span>
            <div class="bar"><i id="prog-bar" style="width:${prog.overall}%"></i></div>
          </div>
          <div class="ov-meta">
            主体结构 <b id="prog-floors">${prog.floorsDone} / ${prog.floorsTotal}</b> 层<br>
            已施工 <b id="prog-days">${prog.daysDone} / ${prog.planDays}</b> 天
          </div>
        </div>

        <form id="progress-form">
          <div class="form-row">
            <label>当前施工节点<input class="text-input" type="text" id="prog-node" maxlength="120" value="${esc(prog.node)}" /></label>
          </div>
          <div class="form-row two">
            <label>计划工期（天）<input class="text-input" type="number" id="prog-plan" min="1" max="999" step="1" value="${prog.planDays}" /></label>
            <label>已完成天数<input class="text-input" type="number" id="prog-days-input" min="0" max="${prog.planDays}" step="1" value="${prog.daysDone}" /></label>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>楼栋</th><th>已完成层数</th><th>总层数</th><th>完成比例</th><th>阶段说明</th></tr></thead>
              <tbody>
                ${prog.buildings.map((b) => `
                  <tr data-bid="${b.id}">
                    <td>${esc(b.name)}</td>
                    <td><input class="cell-input" type="number" min="0" max="${b.floorsTotal}" step="1" value="${b.floorsDone}" data-field="floorsDone" aria-label="${esc(b.name)}已完成层数" /></td>
                    <td class="mono">${b.floorsTotal}</td>
                    <td class="mono" data-field="pct">${b.pct}%</td>
                    <td><input class="stage-input" type="text" maxlength="60" value="${esc(b.stage)}" data-field="stage" aria-label="${esc(b.name)}阶段说明" /></td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
          <div class="form-actions">
            <span class="muted" id="prog-updated">最近更新：${fmtTime(prog.updatedAt)} · ${esc(prog.updatedBy || '—')}</span>
            <button type="submit" class="btn primary" id="prog-save">保存并同步大屏</button>
          </div>
        </form>
      </section>

      <section class="panel">
        <header class="panel-head">
          <div><p class="panel-kicker">ON-SITE SCREEN</p><h3 class="panel-title">现场大屏同步预览</h3></div>
          <span class="badge ok">同步</span>
        </header>
        <div class="screen-preview" id="screen-preview"></div>
        <div class="sync-info">
          <div class="kv-row"><span>同步对象</span><b>现场信息大屏 · 所有在线前端</b></div>
          <div class="kv-row"><span>同步内容</span><b>整体进度 · 楼栋层数 · 阶段说明 · 当前节点</b></div>
          <div class="kv-row"><span>触发方式</span><b>保存后通过 WebSocket 立即推送</b></div>
          <div class="kv-row"><span>最近更新</span><b id="sync-updated">—</b></div>
          <div class="kv-row"><span>在线终端</span><b id="sync-online">—</b></div>
        </div>
        <p class="hint-line">保存后，现场信息大屏的进度数字、楼栋条、节点说明会实时更新；已打开的普通用户前端也会同步刷新。</p>
      </section>
    </div>`

  const form = $('#progress-form')
  form.addEventListener('input', (e) => {
    app.progressDirty = true
    if (e.target.dataset?.field === 'floorsDone') {
      const row = e.target.closest('tr')
      const max = Number(e.target.max) || 0
      let v = Math.trunc(Number(e.target.value))
      if (!Number.isFinite(v)) v = 0
      v = Math.max(0, Math.min(max, v))
      if (String(v) !== e.target.value) e.target.value = String(v)
    }
    refreshProgressDraft()
  })
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const payload = collectProgressForm()
    if (!payload.node) {
      toast('请填写当前施工节点', 'error')
      $('#prog-node').focus()
      return
    }
    if (payload.daysDone > payload.planDays) {
      toast('已完成天数不能大于计划工期', 'error')
      return
    }
    for (const b of payload.buildings) {
      if (!Number.isInteger(b.floorsDone) || b.floorsDone < 0 || b.floorsDone > b.floorsTotal) {
        toast(`${b.name} 已完成层数不合法`, 'error')
        return
      }
      if (!b.stage) {
        toast(`${b.name} 阶段说明不能为空`, 'error')
        return
      }
    }
    const btn = $('#prog-save')
    btn.disabled = true
    try {
      const res = await api('/api/admin/progress', { method: 'PUT', body: payload })
      app.progressDirty = false
      receiveState(res.state)
      toast('施工进度已保存，并同步到现场大屏')
      renderProgress()
    } catch (err) {
      toast(err.message || '保存失败', 'error')
    } finally {
      btn.disabled = false
    }
  })

  refreshProgressDraft()
  updateProgressMeta()
}

function updateProgressMeta() {
  if (app.page !== 'progress') return
  const prog = app.snapshot?.progress
  const updatedEl = $('#sync-updated')
  if (updatedEl && prog) updatedEl.textContent = `${fmtTime(prog.updatedAt)} · ${prog.updatedBy || '—'}`
  const onlineEl = $('#sync-online')
  if (onlineEl) onlineEl.textContent = `${app.presence.total} 台（管理 ${app.presence.admins} / 用户 ${app.presence.users}）`
}

function collectProgressForm() {
  const buildings = $$('#progress-form tbody tr').map((tr) => {
    const base = app.snapshot.progress.buildings.find((b) => b.id === Number(tr.dataset.bid))
    return {
      id: Number(tr.dataset.bid),
      name: base?.name || '',
      floorsDone: Math.trunc(Number(tr.querySelector('[data-field="floorsDone"]').value)),
      floorsTotal: base?.floorsTotal || 0,
      stage: tr.querySelector('[data-field="stage"]').value.trim(),
    }
  })
  return {
    node: $('#prog-node').value.trim(),
    planDays: Math.trunc(Number($('#prog-plan').value)),
    daysDone: Math.trunc(Number($('#prog-days-input').value)),
    buildings,
  }
}

function refreshProgressDraft() {
  if (app.page !== 'progress') return
  const form = $('#progress-form')
  if (!form) return
  const draft = collectProgressForm()
  let totalDone = 0
  let totalAll = 0
  for (const b of draft.buildings) {
    const pct = b.floorsTotal > 0 ? Math.round((b.floorsDone / b.floorsTotal) * 100) : 0
    const row = form.querySelector(`tr[data-bid="${b.id}"]`)
    if (row) row.querySelector('[data-field="pct"]').textContent = `${Math.max(0, Math.min(100, pct))}%`
    totalDone += Number.isFinite(b.floorsDone) ? b.floorsDone : 0
    totalAll += b.floorsTotal
  }
  const overall = totalAll > 0 ? Math.floor((totalDone / totalAll) * 100) : 0
  const overallEl = $('#prog-overall')
  if (overallEl) overallEl.textContent = `${overall}%`
  const barEl = $('#prog-bar')
  if (barEl) barEl.style.width = `${Math.max(0, Math.min(100, overall))}%`
  const floorsEl = $('#prog-floors')
  if (floorsEl) floorsEl.textContent = `${totalDone} / ${totalAll}`
  const daysEl = $('#prog-days')
  if (daysEl) daysEl.textContent = `${Number.isFinite(draft.daysDone) ? draft.daysDone : 0} / ${Number.isFinite(draft.planDays) ? draft.planDays : 0}`
  const preview = $('#screen-preview')
  if (preview) {
    preview.innerHTML = screenPreviewHtml({
      overall,
      floorsDone: totalDone,
      floorsTotal: totalAll,
      planDays: Number.isFinite(draft.planDays) ? draft.planDays : 0,
      daysDone: Number.isFinite(draft.daysDone) ? draft.daysDone : 0,
      node: draft.node,
      updatedBy: app.me?.displayName || '',
      buildings: draft.buildings.map((b) => ({
        name: b.name,
        stage: b.stage,
        sub: b.stage,
        pct: b.floorsTotal > 0 ? Math.round((b.floorsDone / b.floorsTotal) * 100) : 0,
        color: app.snapshot.progress.buildings.find((x) => x.id === b.id)?.color || '#4fd8c4',
      })),
    })
  }
}

function screenPreviewHtml(p) {
  return `
    <div class="sp-top"><b>智慧工地 · 数字孪生管控中心</b><span>施工进度</span></div>
    <div class="sp-label">总体施工进度</div>
    <div class="sp-overall">${p.overall}%</div>
    <div class="sp-node">当前节点：${esc(p.node || '—')}</div>
    <div class="sp-blds">
      ${p.buildings.map((b) => `
        <div class="sp-bld">
          <div class="sp-bld-head"><span>${esc(b.name)} · ${esc(b.stage || b.sub || '')}</span><em>${b.pct}%</em></div>
          <div class="sp-track"><i style="width:${Math.max(0, Math.min(100, b.pct))}%;background:${esc(b.color || '#4fd8c4')}"></i></div>
        </div>`).join('')}
    </div>
    <div class="sp-foot"><span>主体结构 ${p.floorsDone} / ${p.floorsTotal} 层</span><span>已施工 ${p.daysDone} / ${p.planDays} 天</span></div>`
}

function updateProgressPage() {
  if (app.page !== 'progress') return
  const prog = app.snapshot?.progress
  if (!prog) return
  if (app.progressDirty) return
  const preview = $('#screen-preview')
  if (preview) preview.innerHTML = screenPreviewHtml(prog)
  const overallEl = $('#prog-overall')
  if (overallEl) overallEl.textContent = `${prog.overall}%`
  const barEl = $('#prog-bar')
  if (barEl) barEl.style.width = `${prog.overall}%`
  const floorsEl = $('#prog-floors')
  if (floorsEl) floorsEl.textContent = `${prog.floorsDone} / ${prog.floorsTotal}`
  const daysEl = $('#prog-days')
  if (daysEl) daysEl.textContent = `${prog.daysDone} / ${prog.planDays}`
  const updEl = $('#prog-updated')
  if (updEl) updEl.textContent = `最近更新：${fmtTime(prog.updatedAt)} · ${prog.updatedBy || '—'}`
  updateProgressMeta()
}

/* ============================================================
   页面 04：人员与设备 + 仿真数据
   ============================================================ */
let peopleSig = ''
let deviceSig = ''
let alarmSig = ''

function renderPeople() {
  if (app.page !== 'people') return
  $('#content').innerHTML = `
    <section class="panel">
      <header class="panel-head">
        <div><p class="panel-kicker">SITE PERSONNEL</p><h3 class="panel-title">现场作业人员</h3></div>
        <span class="tag">与三维场景 36 名人员对应</span>
      </header>
      <div class="people-summary" id="people-summary"></div>
      <div class="grid-2 people-tables">
        <div>
          <div class="panel-sub"><span>作业区分布</span><em>7 个作业区</em></div>
          <div class="table-wrap"><table class="data-table" id="zone-table"></table></div>
        </div>
        <div>
          <div class="panel-sub"><span>人员名单</span><em>按编号排序</em></div>
          <div class="roster-wrap"><table class="data-table" id="roster-table"></table></div>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="env-head">
        <div>
          <p class="panel-kicker">ENVIRONMENT MONITORING</p>
          <h3 class="panel-title">环境监测与告警 <span class="tag" style="margin-left:6px">仿真数据</span></h3>
        </div>
        <div class="env-controls">
          <button type="button" class="btn small" id="sim-toggle">实时仿真：—</button>
          <div class="seg" id="metric-seg">
            ${METRIC_ORDER.map((m) => `<button type="button" data-metric="${m}" class="${m === app.telemetryMetric ? 'is-active' : ''}">${METRIC_META[m].label}</button>`).join('')}
          </div>
          <div class="seg" id="range-seg">
            <button type="button" data-hours="24" class="${app.telemetryHours === 24 ? 'is-active' : ''}">近 24 小时</button>
            <button type="button" data-hours="168" class="${app.telemetryHours === 168 ? 'is-active' : ''}">近 7 天</button>
          </div>
        </div>
      </div>
      <div class="metric-cards" id="metric-cards"></div>
      <div class="chart-wrap"><canvas id="telemetry-chart" aria-label="环境监测趋势图"></canvas></div>
      <div class="chart-legend" id="chart-legend"></div>
      <div class="panel-sub"><span>环境告警记录</span><em id="alarm-meta">—</em></div>
      <div id="alarm-table"></div>
    </section>

    <section class="panel">
      <header class="panel-head">
        <div><p class="panel-kicker">SITE DEVICES</p><h3 class="panel-title">现场设备状态</h3></div>
        <span class="tag">随风险联动更新</span>
      </header>
      <div id="device-table"></div>
    </section>`

  const content = $('#content')
  $('#sim-toggle').addEventListener('click', async () => {
    const running = !!app.snapshot?.simulatorRunning
    try {
      const res = await api('/api/admin/simulator/toggle', { method: 'POST', body: { running: !running } })
      receiveState(res.state)
      toast(res.running ? '实时仿真数据已开启' : '实时仿真数据已暂停')
      updatePeoplePage()
    } catch (err) {
      toast(err.message || '操作失败', 'error')
    }
  })
  $$('#metric-seg [data-metric]').forEach((btn) => {
    btn.addEventListener('click', () => {
      app.telemetryMetric = btn.dataset.metric
      $$('#metric-seg [data-metric]').forEach((b) => b.classList.toggle('is-active', b === btn))
      updateMetricCards()
      drawTelemetryChart()
      updateChartLegend()
    })
  })
  $$('#range-seg [data-hours]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      app.telemetryHours = Number(btn.dataset.hours)
      $$('#range-seg [data-hours]').forEach((b) => b.classList.toggle('is-active', b === btn))
      await loadTelemetry()
    })
  })

  peopleSig = ''
  deviceSig = ''
  alarmSig = ''
  updatePeoplePage()
}

async function loadPeopleData() {
  try {
    const [telRes, alarmRes] = await Promise.all([
      api(`/api/site/telemetry?hours=${app.telemetryHours}`),
      api('/api/admin/alarms?limit=30'),
    ])
    app.telemetrySeries = telRes.readings || []
    app.alarms = alarmRes.alarms || []
    if (app.page === 'people') {
      updatePeoplePage()
      drawTelemetryChart()
      updateChartLegend()
    }
  } catch (err) {
    toast(err.message || '加载仿真数据失败', 'error')
  }
}

async function loadTelemetry() {
  try {
    const res = await api(`/api/site/telemetry?hours=${app.telemetryHours}`)
    app.telemetrySeries = res.readings || []
    if (app.page === 'people') {
      drawTelemetryChart()
      updateChartLegend()
    }
  } catch (err) {
    toast(err.message || '加载监测数据失败', 'error')
  }
}

function onTelemetryTick(reading, alarm) {
  if (!reading) return
  if (app.snapshot) app.snapshot.telemetryLatest = reading
  if (alarm) app.alarms.unshift(alarm)
  if (app.telemetrySeries.length && reading.ts) {
    const cutoff = Date.now() - app.telemetryHours * 3600 * 1000
    app.telemetrySeries.push({
      ts: reading.ts, tempC: reading.tempC, humidity: reading.humidity, pm25: reading.pm25,
      noiseDb: reading.noiseDb, windMs: reading.windMs, powerKw: reading.powerKw, workersOnsite: reading.workersOnsite,
    })
    if (app.telemetrySeries.length > 1500 || new Date(app.telemetrySeries[0].ts).getTime() < cutoff) {
      app.telemetrySeries = app.telemetrySeries.filter((r) => new Date(r.ts).getTime() >= cutoff)
    }
  }
  if (app.page === 'overview') renderOverview()
  if (app.page === 'people') {
    updateMetricCards()
    drawTelemetryChart()
    if (alarm) renderAlarmTable()
  }
}

function updatePeoplePage() {
  if (app.page !== 'people') return
  const snap = app.snapshot
  if (!snap) return
  updateMetricCards()

  // 人员区（状态变化时才重绘，避免名单滚动位置频繁跳动）
  const p = snap.people
  const sig = p.workers.map((w) => w.status).join('|')
  if (sig !== peopleSig) {
    peopleSig = sig
    $('#people-summary').innerHTML = `
      <div class="ps-cell"><span>现场总人数</span><b>${p.total}</b></div>
      <div class="ps-cell"><span>在岗作业</span><b class="ok">${p.working}</b></div>
      <div class="ps-cell"><span>撤离中</span><b class="warn">${p.evacuating}</b></div>
      <div class="ps-cell"><span>已到达集合点</span><b class="ok">${p.safe}</b></div>
      <div class="ps-cell"><span>返岗中</span><b class="accent">${p.returning}</b></div>`
    $('#zone-table').innerHTML = `
      <thead><tr><th>作业区</th><th>人数</th><th>在岗</th><th>撤离中</th><th>已撤离</th><th>返岗中</th></tr></thead>
      <tbody>
        ${p.zones.map((z) => `
          <tr>
            <td>${esc(z.label)}</td>
            <td class="mono">${z.total}</td>
            <td class="mono">${z.working}</td>
            <td class="mono">${z.evacuating}</td>
            <td class="mono">${z.safe}</td>
            <td class="mono">${z.returning}</td>
          </tr>`).join('')}
      </tbody>`
    $('#roster-table').innerHTML = `
      <thead><tr><th>编号</th><th>姓名</th><th>班组</th><th>岗位</th><th>作业区</th><th>状态</th></tr></thead>
      <tbody>
        ${p.workers.map((w) => `
          <tr>
            <td class="mono">${String(w.id).padStart(2, '0')}</td>
            <td>${esc(w.name)}</td>
            <td>${esc(w.crew)}</td>
            <td>${esc(w.role)}</td>
            <td>${esc(w.zoneLabel)}</td>
            <td><span class="badge ${w.status === '在岗' ? 'ok' : w.status === '已撤离' ? 'accent' : 'warn'}">${esc(w.status)}</span></td>
          </tr>`).join('')}
      </tbody>`
  }

  // 设备台账
  const dsig = snap.devices.map((d) => `${d.code}:${d.status}`).join('|')
  if (dsig !== deviceSig) {
    deviceSig = dsig
    $('#device-table').innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>设备</th><th>类别</th><th>位置</th><th>状态</th><th>说明</th><th>更新时间</th></tr></thead>
          <tbody>
            ${snap.devices.map((d) => {
              const bad = /断电|联动中|故障|播报中/.test(d.status)
              const cls = d.status === '正常' || d.status === '在线' || d.status === '待命' || d.status === '就绪' || d.status === '关闭' || d.status === '运行正常' ? 'ok' : bad ? 'danger' : 'warn'
              return `
                <tr>
                  <td>${esc(d.name)}</td>
                  <td>${esc(d.category)}</td>
                  <td>${esc(d.zone)}</td>
                  <td><span class="badge ${cls}">${esc(d.status)}</span></td>
                  <td class="wrap">${esc(d.detail)}</td>
                  <td class="time">${fmtTime(d.updatedAt)}</td>
                </tr>`
            }).join('')}
          </tbody>
        </table>
      </div>`
  }

  // 仿真开关按钮状态
  const simBtn = $('#sim-toggle')
  if (simBtn) {
    const running = !!snap.simulatorRunning
    simBtn.textContent = running ? '实时仿真：运行中' : '实时仿真：已暂停'
    simBtn.classList.toggle('primary', running)
  }

  // 告警表（首次或数据变化时重绘）
  const asig = app.alarms.map((a) => `${a.id}:${a.status}`).join('|')
  if (asig !== alarmSig) {
    alarmSig = asig
    renderAlarmTable()
  }
}

function updateMetricCards() {
  const el = $('#metric-cards')
  if (!el || app.page !== 'people') return
  const t = app.snapshot?.telemetryLatest
  if (!t) {
    el.innerHTML = '<div class="empty-line">暂无监测数据</div>'
    return
  }
  const meta = METRIC_META[app.telemetryMetric]
  el.innerHTML = `
    <div class="metric-cell ${t.pm25 >= 85 ? 'over' : ''}"><span>PM2.5</span><b>${t.pm25 ?? '—'}<small>μg/m³</small></b></div>
    <div class="metric-cell ${t.noiseDb >= 78 ? 'over' : ''}"><span>施工噪声</span><b>${t.noiseDb ?? '—'}<small>dB</small></b></div>
    <div class="metric-cell ${t.windMs >= 10.8 ? 'over' : ''}"><span>风速</span><b>${t.windMs ?? '—'}<small>m/s</small></b></div>
    <div class="metric-cell ${t.powerKw >= 260 ? 'over' : ''}"><span>用电负荷</span><b>${t.powerKw ?? '—'}<small>kW</small></b></div>
    <div class="metric-cell"><span>温度</span><b>${t.tempC ?? '—'}<small>℃</small></b></div>
    <div class="metric-cell"><span>湿度</span><b>${t.humidity ?? '—'}<small>%</small></b></div>`
  const legend = $('#chart-legend')
  if (legend) {
    legend.innerHTML = `
      <span><i style="border-color:${meta.color}"></i>${esc(meta.label)}（${esc(meta.unit)}）</span>
      ${meta.threshold != null ? `<span><i class="dash"></i>告警阈值 ${meta.threshold}${esc(meta.unit)}</span>` : ''}
      <span class="dim">最近采样 ${fmtFullTime(t.ts)}</span>`
  }
}

function updateChartLegend() {
  if (app.page !== 'people') return
  const meta = METRIC_META[app.telemetryMetric]
  const legend = $('#chart-legend')
  if (!legend) return
  const latest = app.snapshot?.telemetryLatest
  legend.innerHTML = `
    <span><i style="border-color:${meta.color}"></i>${esc(meta.label)}（${esc(meta.unit)}）</span>
    ${meta.threshold != null ? `<span><i class="dash"></i>告警阈值 ${meta.threshold}${esc(meta.unit)}</span>` : ''}
    <span class="dim">采样间隔：仿真数据每小时/每 5 秒 · 最近 ${latest ? fmtFullTime(latest.ts) : '—'}</span>`
}

function drawTelemetryChart() {
  if (app.page !== 'people') return
  const canvas = $('#telemetry-chart')
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  if (rect.width < 20 || rect.height < 20) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const W = rect.width
  const H = rect.height
  canvas.width = Math.round(W * dpr)
  canvas.height = Math.round(H * dpr)
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, W, H)

  const meta = METRIC_META[app.telemetryMetric]
  const data = (app.telemetrySeries || []).filter((r) => Number.isFinite(r[app.telemetryMetric]))
  if (data.length < 2) {
    ctx.fillStyle = '#68737e'
    ctx.font = '12px "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('暂无足够监测数据', W / 2, H / 2)
    return
  }

  const padL = 48
  const padR = 18
  const padT = 16
  const padB = 26
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const values = data.map((r) => r[app.telemetryMetric])
  let min = Math.min(...values)
  let max = Math.max(...values)
  if (meta.threshold != null) max = Math.max(max, meta.threshold)
  const span0 = max - min || Math.abs(max) || 1
  min = Math.max(0, min - span0 * 0.12)
  max = max + span0 * 0.12
  const span = max - min || 1
  const xOf = (i) => padL + (i / (data.length - 1)) * plotW
  const yOf = (v) => padT + ((max - v) / span) * plotH

  // 网格与纵轴刻度
  ctx.font = '10.5px "Bahnschrift", "Microsoft YaHei", monospace'
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  const ticks = 4
  for (let i = 0; i <= ticks; i += 1) {
    const y = padT + (plotH * i) / ticks
    const val = max - (span * i) / ticks
    ctx.strokeStyle = 'rgba(255,255,255,0.06)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(padL, y)
    ctx.lineTo(W - padR, y)
    ctx.stroke()
    ctx.fillStyle = '#7c8793'
    const digits = span < 8 ? 1 : 0
    ctx.fillText(val.toFixed(digits), padL - 8, y)
  }

  // 横轴时间
  const formatAxis = (iso) => {
    const d = new Date(iso)
    if (app.telemetryHours > 24) return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:00`
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  ctx.fillStyle = '#7c8793'
  ctx.textBaseline = 'top'
  const labels = [0, Math.floor((data.length - 1) / 2), data.length - 1]
  labels.forEach((idx, n) => {
    ctx.textAlign = n === 0 ? 'left' : n === labels.length - 1 ? 'right' : 'center'
    const txt = formatAxis(data[idx].ts)
    const x = Math.max(padL, Math.min(W - padR, xOf(idx)))
    ctx.fillText(txt, x, padT + plotH + 8)
  })

  // 阈值线
  if (meta.threshold != null && meta.threshold >= min && meta.threshold <= max) {
    const y = yOf(meta.threshold)
    ctx.save()
    ctx.strokeStyle = 'rgba(225, 83, 72, 0.8)'
    ctx.lineWidth = 1
    ctx.setLineDash([4, 4])
    ctx.beginPath()
    ctx.moveTo(padL, y)
    ctx.lineTo(W - padR, y)
    ctx.stroke()
    ctx.restore()
    ctx.fillStyle = '#ff8d83'
    ctx.textAlign = 'right'
    ctx.textBaseline = 'bottom'
    ctx.font = '10px "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.fillText(`告警阈值 ${meta.threshold} ${meta.unit}`, W - padR - 4, y - 4)
  }

  // 折线 + 渐变面积
  const linePath = new Path2D()
  data.forEach((r, i) => {
    const x = xOf(i)
    const y = yOf(r[app.telemetryMetric])
    if (i === 0) linePath.moveTo(x, y)
    else linePath.lineTo(x, y)
  })
  const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH)
  grad.addColorStop(0, `${meta.color}38`)
  grad.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.save()
  ctx.beginPath()
  ctx.rect(padL, padT, plotW, plotH)
  ctx.clip()
  const area = new Path2D(linePath)
  area.lineTo(xOf(data.length - 1), padT + plotH)
  area.lineTo(xOf(0), padT + plotH)
  area.closePath()
  ctx.fillStyle = grad
  ctx.fill(area)
  ctx.restore()
  ctx.strokeStyle = meta.color
  ctx.lineWidth = 1.6
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.stroke(linePath)

  // 最新点
  const last = data[data.length - 1]
  const lx = xOf(data.length - 1)
  const ly = yOf(last[app.telemetryMetric])
  ctx.beginPath()
  ctx.arc(lx, ly, 3, 0, Math.PI * 2)
  ctx.fillStyle = meta.color
  ctx.fill()
  ctx.strokeStyle = '#0a0d11'
  ctx.lineWidth = 1.5
  ctx.stroke()
}

function renderAlarmTable() {
  if (app.page !== 'people') return
  const box = $('#alarm-table')
  if (!box) return
  const meta = $('#alarm-meta')
  if (meta) meta.textContent = `共 ${app.alarms.length} 条 · 未处置 ${app.alarms.filter((a) => a.status === 'open').length} 条`
  box.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>时间</th><th>监测项</th><th>实测 / 阈值</th><th>级别</th><th>告警内容</th><th>位置</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>
          ${app.alarms.length ? app.alarms.map((a) => `
            <tr>
              <td class="time">${fmtTime(a.ts)}</td>
              <td>${esc(METRIC_META[a.metric]?.label || a.metric)}</td>
              <td class="mono">${a.value}${esc(a.unit)} / ${a.threshold}${esc(a.unit)}</td>
              <td><span class="badge ${a.level === '重要' ? 'danger' : 'warn'}">${esc(a.level)}</span></td>
              <td class="wrap">${esc(a.message)}</td>
              <td>${esc(a.zone)}</td>
              <td><span class="badge ${a.status === 'open' ? 'danger' : 'ok'}">${a.status === 'open' ? '待处置' : '已处置'}</span></td>
              <td>${a.status === 'open' ? `<button type="button" class="btn small" data-handle-alarm="${a.id}">处置</button>` : `<span class="dim">${esc(a.handledBy || '')} ${a.note ? '· ' + esc(a.note) : ''}</span>`}</td>
            </tr>`).join('') : '<tr><td colspan="8" class="empty-cell">暂无告警记录</td></tr>'}
        </tbody>
      </table>
    </div>`
  $$('[data-handle-alarm]', box).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.handleAlarm)
      const ok = await confirmAction({
        title: '处置环境告警',
        message: '确认已现场核实并完成处置？系统将记录当前管理员与处置时间。',
        confirmText: '标记已处置',
      })
      if (!ok) return
      try {
        const res = await api(`/api/admin/alarms/${id}/handle`, { method: 'POST', body: { note: '已现场核实并处置' } })
        app.alarms = app.alarms.map((a) => (a.id === id ? res.alarm : a))
        alarmSig = ''
        updatePeoplePage()
        toast('告警已标记为已处置')
      } catch (err) {
        toast(err.message || '操作失败', 'error')
      }
    })
  })
}

/* ============================================================
   页面 05：事件记录
   ============================================================ */
let recordsReloadTimer = null
function scheduleReloadLogs() {
  if (app.page !== 'records') return
  if (recordsReloadTimer) clearTimeout(recordsReloadTimer)
  recordsReloadTimer = setTimeout(() => {
    recordsReloadTimer = null
    loadRecords().catch(() => {})
  }, 500)
}

function renderRecords() {
  if (app.page !== 'records') return
  $('#content').innerHTML = `
    <section class="panel">
      <header class="panel-head">
        <div><p class="panel-kicker">SITE RECORDS</p><h3 class="panel-title">历史记录</h3></div>
        <button type="button" class="btn ghost small" id="records-refresh">刷新</button>
      </header>
      <div class="tabs" id="records-tabs">
        <button type="button" class="tab-btn ${app.recordsTab === 'risk' ? 'is-active' : ''}" data-tab="risk">风险事件</button>
        <button type="button" class="tab-btn ${app.recordsTab === 'broadcast' ? 'is-active' : ''}" data-tab="broadcast">广播记录</button>
        <button type="button" class="tab-btn ${app.recordsTab === 'audit' ? 'is-active' : ''}" data-tab="audit">操作日志</button>
      </div>
      <div class="records-toolbar">
        <span class="muted" id="records-meta">—</span>
      </div>
      <div id="records-table"><div class="empty-line">正在加载记录…</div></div>
    </section>`

  $$('#records-tabs [data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      app.recordsTab = btn.dataset.tab
      $$('#records-tabs [data-tab]').forEach((b) => b.classList.toggle('is-active', b === btn))
      renderRecordsTable()
      loadRecords().catch((err) => toast(err.message || '加载失败', 'error'))
    })
  })
  $('#records-refresh').addEventListener('click', () => {
    loadRecords().then(() => toast('记录已刷新')).catch((err) => toast(err.message || '加载失败', 'error'))
  })
  renderRecordsTable()
}

async function loadRecords() {
  const tab = app.recordsTab
  const res = await api(`/api/admin/logs/${tab}?limit=100`)
  app.logs[tab] = res.logs || []
  if (app.page === 'records' && app.recordsTab === tab) renderRecordsTable()
}

function renderRecordsTable() {
  if (app.page !== 'records') return
  const box = $('#records-table')
  if (!box) return
  const tab = app.recordsTab
  const logs = app.logs[tab] || []
  const meta = $('#records-meta')
  if (meta) {
    const names = { risk: '风险事件', broadcast: '广播记录', audit: '操作日志' }
    meta.textContent = `${names[tab]} · 最近 ${logs.length} 条（最多显示 100 条）`
  }
  if (!logs.length) {
    box.innerHTML = '<div class="empty-line">暂无记录</div>'
    return
  }
  if (tab === 'risk') {
    box.innerHTML = `
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>时间</th><th>风险</th><th>动作</th><th>详情</th><th>操作人</th></tr></thead>
        <tbody>${logs.map((l) => `
          <tr>
            <td class="time">${fmtFullTime(l.ts)}</td>
            <td>${esc(l.riskType === 'all' ? '全部' : RISK_LABELS[l.riskType] || l.riskType)}</td>
            <td>${esc(ACTION_LABELS[l.action] || l.action)}</td>
            <td class="wrap">${esc(l.detail)}</td>
            <td>${esc(l.operatorName)}</td>
          </tr>`).join('')}</tbody>
      </table></div>`
  } else if (tab === 'broadcast') {
    box.innerHTML = `
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>时间</th><th>类型</th><th>播报内容</th><th>操作人</th></tr></thead>
        <tbody>${logs.map((l) => `
          <tr>
            <td class="time">${fmtFullTime(l.ts)}</td>
            <td><span class="badge ${l.kind === 'notice' ? 'accent' : l.kind === 'alarm' ? 'danger' : 'ok'}">${esc(BROADCAST_KIND_LABELS[l.kind] || l.kind)}</span></td>
            <td class="wrap">${esc(l.text)}</td>
            <td>${esc(l.operatorName)}</td>
          </tr>`).join('')}</tbody>
      </table></div>`
  } else {
    box.innerHTML = `
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>时间</th><th>操作人</th><th>操作</th><th>详情</th></tr></thead>
        <tbody>${logs.map((l) => `
          <tr>
            <td class="time">${fmtFullTime(l.ts)}</td>
            <td>${esc(l.userName)}</td>
            <td>${esc(l.action)}</td>
            <td class="wrap">${esc(l.detail)}</td>
          </tr>`).join('')}</tbody>
      </table></div>`
  }
}

/* ============================================================
   页面 06：账号管理
   ============================================================ */
function renderAccounts() {
  if (app.page !== 'accounts') return
  $('#content').innerHTML = `
    <section class="panel">
      <header class="panel-head">
        <div><p class="panel-kicker">ACCOUNT MANAGEMENT</p><h3 class="panel-title">账号与权限</h3></div>
        <button type="button" class="btn primary" id="btn-add-user">新增账号</button>
      </header>
      <div class="panel-sub"><span>系统账号</span><em>管理员可进入后台管理；普通用户仅进入前端三维场景，前端操作仅本机生效</em></div>
      <div id="accounts-table"><div class="empty-line">正在加载账号…</div></div>
    </section>`
  $('#btn-add-user').addEventListener('click', () => openUserModal(null))
  renderAccountsTable()
}

async function loadUsers() {
  const res = await api('/api/admin/users')
  app.users = res.users || []
  if (app.page === 'accounts') renderAccountsTable()
}

function renderAccountsTable() {
  if (app.page !== 'accounts') return
  const box = $('#accounts-table')
  if (!box) return
  const users = app.users || []
  if (!users.length) {
    box.innerHTML = '<div class="empty-line">暂无账号数据</div>'
    return
  }
  box.innerHTML = `
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>登录名</th><th>姓名</th><th>角色</th><th>部门 / 岗位</th><th>状态</th><th>最近登录</th><th>操作</th></tr></thead>
      <tbody>
        ${users.map((u) => {
          const isSelf = app.me && u.id === app.me.id
          return `
            <tr>
              <td class="mono">${esc(u.username)}</td>
              <td>${esc(u.displayName)}</td>
              <td><span class="badge ${u.role === 'admin' ? 'accent' : ''}">${u.role === 'admin' ? '管理员' : '普通用户'}</span></td>
              <td>${esc([u.crew, u.title].filter(Boolean).join(' · ') || '—')}</td>
              <td><span class="badge ${u.status === 'active' ? 'ok' : 'danger'}">${u.status === 'active' ? '启用' : '已停用'}</span></td>
              <td class="time">${fmtTime(u.lastLoginAt)}</td>
              <td>
                <button type="button" class="btn small" data-edit-user="${u.id}">编辑</button>
                <button type="button" class="btn small" data-reset-user="${u.id}">重置密码</button>
                <button type="button" class="btn small ${u.status === 'active' ? 'danger' : ''}" data-toggle-user="${u.id}" ${isSelf ? 'disabled title="不能停用当前登录账号"' : ''}>${u.status === 'active' ? '停用' : '启用'}</button>
              </td>
            </tr>`
        }).join('')}
      </tbody>
    </table></div>`
  $$('[data-edit-user]', box).forEach((btn) => {
    btn.addEventListener('click', () => {
      const user = app.users.find((u) => u.id === Number(btn.dataset.editUser))
      if (user) openUserModal(user)
    })
  })
  $$('[data-reset-user]', box).forEach((btn) => {
    btn.addEventListener('click', () => {
      const user = app.users.find((u) => u.id === Number(btn.dataset.resetUser))
      if (user) openResetPasswordModal(user)
    })
  })
  $$('[data-toggle-user]', box).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const user = app.users.find((u) => u.id === Number(btn.dataset.toggleUser))
      if (!user) return
      const next = user.status === 'active' ? 'disabled' : 'active'
      if (next === 'disabled') {
        const ok = await confirmAction({
          title: `停用账号「${user.username}」？`,
          message: '停用后该账号无法登录系统，已有登录状态将在下次请求时失效。',
          confirmText: '停用账号',
          danger: true,
        })
        if (!ok) return
      }
      try {
        await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: { status: next } })
        toast(next === 'active' ? '账号已启用' : '账号已停用')
        await loadUsers()
      } catch (err) {
        toast(err.message || '操作失败', 'error')
      }
    })
  })
}

function openUserModal(user) {
  const editing = !!user
  const modal = showModal(`
    <header class="modal-head"><h3>${editing ? '编辑账号' : '新增账号'}</h3></header>
    <form id="user-form">
      <div class="modal-body">
        <div class="modal-grid two">
          <label class="field">登录名<input class="text-input" id="uf-username" type="text" maxlength="20" value="${editing ? esc(user.username) : ''}" ${editing ? 'disabled' : ''} placeholder="字母/数字/下划线" /></label>
          <label class="field">姓名<input class="text-input" id="uf-name" type="text" maxlength="20" value="${editing ? esc(user.displayName) : ''}" placeholder="真实姓名" /></label>
        </div>
        <div class="modal-grid two">
          <label class="field">角色
            <select class="text-input" id="uf-role">
              <option value="user" ${editing && user.role === 'user' ? 'selected' : ''}>普通用户（仅前端浏览）</option>
              <option value="admin" ${editing && user.role === 'admin' ? 'selected' : ''}>管理员（可进入后台）</option>
            </select>
          </label>
          <label class="field">部门<input class="text-input" id="uf-crew" type="text" maxlength="30" value="${editing ? esc(user.crew || '') : ''}" placeholder="如：项目管理部" /></label>
        </div>
        <div class="modal-grid two">
          <label class="field">岗位<input class="text-input" id="uf-title" type="text" maxlength="30" value="${editing ? esc(user.title || '') : ''}" placeholder="如：安全员" /></label>
          ${editing ? '' : `<label class="field">初始密码<input class="text-input" id="uf-password" type="password" maxlength="40" placeholder="至少 6 位" /></label>`}
        </div>
        ${editing ? '' : '<p class="dim" style="font-size:11.5px">普通用户登录后进入三维前端页面；管理员登录后进入本后台，也可从右上角进入前端。</p>'}
      </div>
      <footer class="modal-foot">
        <button type="button" class="btn ghost" data-act="cancel">取消</button>
        <button type="submit" class="btn primary">${editing ? '保存修改' : '创建账号'}</button>
      </footer>
    </form>`)
  modal.querySelector('[data-act="cancel"]').addEventListener('click', closeModal)
  const form = modal.querySelector('#user-form')
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const displayName = modal.querySelector('#uf-name').value.trim()
    const role = modal.querySelector('#uf-role').value
    const crew = modal.querySelector('#uf-crew').value.trim()
    const title = modal.querySelector('#uf-title').value.trim()
    if (!displayName) {
      toast('请填写姓名', 'error')
      return
    }
    try {
      if (editing) {
        await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: { displayName, role, crew, title } })
        toast('账号资料已保存')
      } else {
        const username = modal.querySelector('#uf-username').value.trim()
        const password = modal.querySelector('#uf-password').value
        if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
          toast('登录名需为 3~20 位字母、数字或下划线', 'error')
          return
        }
        if (password.length < 6) {
          toast('初始密码至少 6 位', 'error')
          return
        }
        await api('/api/admin/users', { method: 'POST', body: { username, password, displayName, role, crew, title } })
        toast('账号已创建')
      }
      closeModal()
      await loadUsers()
    } catch (err) {
      toast(err.message || '保存失败', 'error')
    }
  })
}

function openResetPasswordModal(user) {
  const modal = showModal(`
    <header class="modal-head"><h3>重置密码 · ${esc(user.displayName)}（${esc(user.username)}）</h3></header>
    <form id="reset-form">
      <div class="modal-body">
        <label class="field">新密码<input class="text-input" id="rf-password" type="password" maxlength="40" placeholder="至少 6 位" /></label>
        <p style="font-size:11.5px">重置后原密码立即失效，请将新密码告知账号使用人。</p>
      </div>
      <footer class="modal-foot">
        <button type="button" class="btn ghost" data-act="cancel">取消</button>
        <button type="submit" class="btn primary">确认重置</button>
      </footer>
    </form>`)
  modal.querySelector('[data-act="cancel"]').addEventListener('click', closeModal)
  modal.querySelector('#reset-form').addEventListener('submit', async (e) => {
    e.preventDefault()
    const pwd = modal.querySelector('#rf-password').value
    if (pwd.length < 6) {
      toast('新密码至少 6 位', 'error')
      return
    }
    try {
      await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: { password: pwd } })
      closeModal()
      toast('密码已重置')
    } catch (err) {
      toast(err.message || '重置失败', 'error')
    }
  })
}

/* ============================================================
   启动
   ============================================================ */
function bindStaticEvents() {
  $('#side-nav').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-page]')
    if (btn) go(btn.dataset.page)
  })
  $('#content').addEventListener('click', (e) => {
    const el = e.target.closest('[data-goto]')
    if (el) go(el.dataset.goto)
  })
  $('#btn-logout').addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST' }) } catch {}
    location.replace('/login.html')
  })
  window.addEventListener('resize', () => {
    if (app.page === 'people') drawTelemetryChart()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal()
  })
  setInterval(() => {
    const el = $('#clock')
    if (el) el.textContent = fmtClock(new Date().toISOString())
  }, 1000)
  const clock = $('#clock')
  if (clock) clock.textContent = fmtClock(new Date().toISOString())
}

async function boot() {
  bindStaticEvents()
  const base = await resolveApiBase()
  if (base === null) {
    $('#content').innerHTML = '<section class="panel"><div class="empty-line">未连接到后端服务，请先在项目目录运行 npm run dev（或 npm start），然后刷新本页。</div></section>'
    return
  }
  try {
    const meRes = await api('/api/auth/me')
    app.me = meRes.user
  } catch {
    return
  }
  if (app.me.role !== 'admin') {
    location.replace('/')
    return
  }
  updateTopbar()
  try {
    const snap = await api('/api/site/snapshot')
    app.snapshot = snap
    app.lastVersion = snap.version
    updateTopbar()
  } catch (err) {
    toast(err.message || '加载现场数据失败', 'error')
  }
  connectSocket()
  go('overview')
}

boot()
