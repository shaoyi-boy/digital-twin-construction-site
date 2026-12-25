// 后端入口：Express REST + Socket.IO + 静态站点托管
// 开发时由 Vite 代理 /api 与 /socket.io 到这里；生产时同时托管 dist 前端与后台页面
import express from 'express'
import cookieParser from 'cookie-parser'
import { createServer } from 'node:http'
import { Server as SocketIO } from 'socket.io'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { db, migrate, nowIso, isSeeded, addAudit } from './db.js'
import { seedDatabase } from './seed.js'
import {
  COOKIE_NAME, hashPassword, verifyPassword, signToken, setAuthCookie, clearAuthCookie,
  publicUser, authRequired, adminRequired, resolveUserFromToken, touchLogin,
} from './auth.js'
import {
  HttpError, initService, getSnapshot, getProgress, getTelemetrySeries,
  toggleRisk, toggleMeasure, clearAllRisks, sendBroadcast, updateProgress,
  setSimulatorRunning, markAlarmHandled,
} from './site-service.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, '..')
const DIST = join(ROOT, 'dist')
const PORT = Number(process.env.PORT || 3001)

migrate()
if (!isSeeded()) {
  console.log('[init] 数据库为空，写入初始仿真数据集…')
  seedDatabase({ force: true })
}

const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '128kb' }))
app.use(cookieParser())

// 允许本机其它端口（如 IDE 预览页、静态服务器）带 Cookie 调用接口
app.use((req, res, next) => {
  const origin = req.headers.origin
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Credentials', 'true')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS')
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204)
  next()
})

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'digital-twin-site', time: nowIso() })
})

const wrap = (fn) => (req, res) => {
  try {
    const out = fn(req, res)
    if (out !== undefined && !res.headersSent) res.json(out)
  } catch (err) {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message })
    } else {
      console.error('[api]', err)
      res.status(500).json({ error: '服务器处理失败，请稍后重试' })
    }
  }
}

/* ============================ 认证 ============================ */
app.post('/api/auth/login', wrap((req, res) => {
  const username = String(req.body?.username || '').trim()
  const password = String(req.body?.password || '')
  if (!username || !password) throw new HttpError(400, '请输入账号和密码')
  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username)
  if (!row || !verifyPassword(password, row.password_hash)) throw new HttpError(401, '账号或密码错误')
  if (row.status !== 'active') throw new HttpError(403, '账号已停用，请联系管理员')
  touchLogin(row.id)
  row.last_login_at = nowIso()
  setAuthCookie(res, signToken(row))
  const user = publicUser(row)
  addAudit(user, '登录', row.role === 'admin' ? '管理员登录后台' : '普通用户登录前端')
  return { user }
}))

app.post('/api/auth/logout', wrap((req, res) => {
  const token = req.cookies?.[COOKIE_NAME]
  const row = resolveUserFromToken(token)
  if (row) addAudit(publicUser(row), '退出', '退出登录')
  clearAuthCookie(res)
  return { ok: true }
}))

app.get('/api/auth/me', authRequired, wrap((req) => ({ user: req.user })))

/* ============================ 公共只读 ============================ */
const siteRead = [authRequired]
app.get('/api/site/snapshot', ...siteRead, wrap(() => getSnapshot()))
app.get('/api/site/progress', ...siteRead, wrap(() => getProgress()))
app.get('/api/site/telemetry', ...siteRead, wrap((req) => ({
  hours: Number(req.query.hours) || 24,
  readings: getTelemetrySeries(req.query.hours),
})))
app.get('/api/site/alarms', ...siteRead, wrap((req) => {
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50))
  const rows = db.prepare('SELECT * FROM alarm_records ORDER BY ts DESC, id DESC LIMIT ?').all(limit)
  return { alarms: rows.map(mapAlarm) }
}))

/* ============================ 后台管理 ============================ */
const admin = express.Router()
admin.use(adminRequired)

admin.post('/risk/toggle', wrap((req) => {
  const kind = String(req.body?.kind || '')
  const active = toggleRisk(kind, req.user)
  return { active, state: getSnapshot() }
}))

admin.post('/risk/clear', wrap((req) => {
  clearAllRisks(req.user)
  return { state: getSnapshot() }
}))

admin.post('/measure/toggle', wrap((req) => {
  const key = String(req.body?.key || '')
  const active = toggleMeasure(key, req.user)
  return { active, state: getSnapshot() }
}))

admin.post('/broadcast', wrap((req) => {
  const payload = sendBroadcast(req.body?.text, req.user)
  return { broadcast: payload }
}))

admin.put('/progress', wrap((req) => {
  const progress = updateProgress(req.body || {}, req.user)
  return { progress, state: getSnapshot() }
}))

admin.get('/logs/:type', wrap((req) => {
  const type = String(req.params.type || '')
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 80))
  if (type === 'risk') {
    const rows = db.prepare('SELECT * FROM risk_events ORDER BY ts DESC, id DESC LIMIT ?').all(limit)
    return { logs: rows.map((r) => ({ id: r.id, ts: r.ts, riskType: r.risk_type, action: r.action, detail: r.detail, operatorName: r.operator_name })) }
  }
  if (type === 'broadcast') {
    const rows = db.prepare('SELECT * FROM broadcast_logs ORDER BY ts DESC, id DESC LIMIT ?').all(limit)
    return { logs: rows.map((r) => ({ id: r.id, ts: r.ts, kind: r.kind, riskType: r.risk_type, text: r.text, operatorName: r.operator_name })) }
  }
  if (type === 'audit') {
    const rows = db.prepare('SELECT * FROM audit_logs ORDER BY ts DESC, id DESC LIMIT ?').all(limit)
    return { logs: rows.map((r) => ({ id: r.id, ts: r.ts, userName: r.user_name, action: r.action, detail: r.detail })) }
  }
  throw new HttpError(400, '未知的日志类型')
}))

admin.get('/alarms', wrap((req) => {
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50))
  const rows = db.prepare('SELECT * FROM alarm_records ORDER BY ts DESC, id DESC LIMIT ?').all(limit)
  return { alarms: rows.map(mapAlarm) }
}))

admin.post('/alarms/:id/handle', wrap((req) => {
  const row = markAlarmHandled(req.params.id, req.user, req.body?.note || '')
  return { alarm: mapAlarm(row) }
}))

admin.get('/users', wrap(() => {
  const rows = db.prepare('SELECT * FROM users ORDER BY id').all()
  return { users: rows.map(publicUser) }
}))

admin.post('/users', wrap((req) => {
  const username = String(req.body?.username || '').trim()
  const displayName = String(req.body?.displayName || '').trim()
  const role = req.body?.role === 'admin' ? 'admin' : 'user'
  const crew = String(req.body?.crew || '').trim().slice(0, 30)
  const title = String(req.body?.title || '').trim().slice(0, 30)
  const password = String(req.body?.password || '')
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) throw new HttpError(400, '登录名需为 3~20 位字母、数字或下划线')
  if (!displayName || displayName.length > 20) throw new HttpError(400, '姓名需为 1~20 个字符')
  if (password.length < 6) throw new HttpError(400, '初始密码至少 6 位')
  if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) throw new HttpError(409, '该登录名已存在')
  const info = db.prepare(
    `INSERT INTO users (username, password_hash, display_name, role, crew, title, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`
  ).run(username, hashPassword(password), displayName, role, crew, title, nowIso())
  addAudit(req.user, '新增账号', `${username}（${displayName}，${role === 'admin' ? '管理员' : '普通用户'}）`)
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(info.lastInsertRowid))
  return { user: publicUser(row) }
}))

admin.patch('/users/:id', wrap((req) => {
  const id = Number(req.params.id)
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id)
  if (!row) throw new HttpError(404, '账号不存在')
  const body = req.body || {}
  const next = {
    username: body.username !== undefined ? String(body.username).trim() : row.username,
    display_name: body.displayName !== undefined ? String(body.displayName).trim() : row.display_name,
    role: body.role !== undefined ? (body.role === 'admin' ? 'admin' : 'user') : row.role,
    crew: body.crew !== undefined ? String(body.crew).trim().slice(0, 30) : row.crew,
    title: body.title !== undefined ? String(body.title).trim().slice(0, 30) : row.title,
    status: body.status !== undefined ? (body.status === 'disabled' ? 'disabled' : 'active') : row.status,
  }
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(next.username)) {
    throw new HttpError(400, '登录名需为 3~20 位字母、数字或下划线')
  }
  if (next.username !== row.username) {
    const taken = db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(next.username, id)
    if (taken) throw new HttpError(409, '该登录名已存在')
  }
  if (!next.display_name || next.display_name.length > 20) throw new HttpError(400, '姓名需为 1~20 个字符')
  if (id === req.user.id && (next.status !== 'active' || next.role !== 'admin')) {
    throw new HttpError(400, '不能停用或降级当前登录账号')
  }
  if (row.role === 'admin' && row.status === 'active' && (next.role !== 'admin' || next.status !== 'active')) {
    const otherAdmin = db.prepare(
      "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active' AND id != ?"
    ).get(id).n
    if (!otherAdmin) throw new HttpError(400, '至少保留一名启用状态的管理员')
  }
  let passwordHash = row.password_hash
  if (body.password !== undefined && body.password !== '') {
    const pwd = String(body.password)
    if (pwd.length < 6) throw new HttpError(400, '新密码至少 6 位')
    passwordHash = hashPassword(pwd)
  }
  db.prepare(
    'UPDATE users SET username = ?, display_name = ?, role = ?, crew = ?, title = ?, status = ?, password_hash = ? WHERE id = ?'
  ).run(next.username, next.display_name, next.role, next.crew, next.title, next.status, passwordHash, id)
  const changes = []
  if (next.username !== row.username) changes.push(`登录名→${next.username}`)
  if (next.display_name !== row.display_name) changes.push(`姓名→${next.display_name}`)
  if (next.role !== row.role) changes.push(`角色→${next.role === 'admin' ? '管理员' : '普通用户'}`)
  if (next.status !== row.status) changes.push(next.status === 'active' ? '启用账号' : '停用账号')
  if (body.password) changes.push('重置密码')
  addAudit(req.user, '修改账号', `${row.username}：${changes.join('、') || '保存资料'}`)
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id)
  return { user: publicUser(updated) }
}))

admin.post('/simulator/toggle', wrap((req) => {
  const running = setSimulatorRunning(req.body?.running !== false, req.user)
  return { running, state: getSnapshot() }
}))

app.use('/api/admin', admin)

app.use('/api', (req, res) => res.status(404).json({ error: '接口不存在' }))

/* ============================ 静态资源（生产） ============================ */
if (existsSync(DIST)) {
  app.use(express.static(DIST))
  app.get('/login', (req, res) => res.sendFile(join(DIST, 'login.html')))
  app.get('/admin', (req, res) => res.redirect('/admin/'))
}

/* ============================ HTTP + Socket.IO ============================ */
const server = createServer(app)
const io = new SocketIO(server, {
  cors: { origin: true, credentials: true },
})

function socketUser(socket) {
  const header = socket.handshake.headers?.cookie || ''
  let token = null
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=')
    if (k === COOKIE_NAME) token = decodeURIComponent(rest.join('='))
  }
  const row = resolveUserFromToken(token)
  return row ? publicUser(row) : null
}

function emitPresence() {
  const list = [...io.sockets.sockets.values()].filter((s) => s.user)
  io.emit('presence', {
    total: list.length,
    admins: list.filter((s) => s.user.role === 'admin').length,
    users: list.filter((s) => s.user.role === 'user').length,
  })
}

io.use((socket, next) => {
  const user = socketUser(socket)
  if (!user) return next(new Error('unauthorized'))
  socket.user = user
  next()
})

io.on('connection', (socket) => {
  socket.emit('site:state', getSnapshot())
  emitPresence()
  socket.on('disconnect', emitPresence)
})

initService(io)

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[server] 工地数字孪生后端已启动：http://localhost:${PORT}`)
  if (existsSync(DIST)) {
    console.log(`[server] 前端页面：http://localhost:${PORT}/  管理后台：http://localhost:${PORT}/admin/`)
  } else {
    console.log('[server] 尚未构建 dist，开发时请使用 Vite（5173）访问页面')
  }
})

function mapAlarm(r) {
  return {
    id: r.id,
    ts: r.ts,
    metric: r.metric,
    value: r.value,
    unit: r.unit,
    level: r.level,
    threshold: r.threshold,
    message: r.message,
    zone: r.zone,
    status: r.status,
    handledBy: r.handled_by,
    handledAt: r.handled_at,
    note: r.note,
  }
}
