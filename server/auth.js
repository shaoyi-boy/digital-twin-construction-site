// 登录鉴权：bcrypt 密码哈希 + JWT（httpOnly Cookie），接口与 WebSocket 共用
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { db, nowIso } from './db.js'

const JWT_SECRET = process.env.JWT_SECRET || 'digital-twin-site-local-secret-2026'
const TOKEN_TTL = '12h'
export const COOKIE_NAME = 'dt_token'

export function hashPassword(plain) {
  return bcrypt.hashSync(String(plain), 10)
}

export function verifyPassword(plain, hash) {
  try {
    return bcrypt.compareSync(String(plain), hash)
  } catch {
    return false
  }
}

export function signToken(user) {
  return jwt.sign({ uid: user.id, role: user.role, username: user.username }, JWT_SECRET, {
    expiresIn: TOKEN_TTL,
  })
}

export function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET)
  } catch {
    return null
  }
}

export function publicUser(row) {
  if (!row) return null
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    crew: row.crew,
    title: row.title,
    status: row.status,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  }
}

export function tokenFromRequest(req) {
  if (req.cookies?.[COOKIE_NAME]) return req.cookies[COOKIE_NAME]
  const h = req.headers?.authorization || ''
  if (h.startsWith('Bearer ')) return h.slice(7)
  return null
}

export function resolveUserFromToken(token) {
  if (!token) return null
  const payload = verifyToken(token)
  if (!payload?.uid) return null
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.uid)
  if (!row || row.status !== 'active') return null
  return row
}

export function authRequired(req, res, next) {
  const row = resolveUserFromToken(tokenFromRequest(req))
  if (!row) return res.status(401).json({ error: '未登录或登录已过期' })
  req.userRow = row
  req.user = publicUser(row)
  next()
}

export function adminRequired(req, res, next) {
  authRequired(req, res, () => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: '需要管理员权限' })
    next()
  })
}

export function setAuthCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 12 * 60 * 60 * 1000,
    path: '/',
  })
}

export function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME, { path: '/' })
}

export function touchLogin(userId) {
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), userId)
}
