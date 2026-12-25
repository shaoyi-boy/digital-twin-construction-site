// 登录会话：获取当前用户、按角色跳转、退出登录、前端账号条
// 正常通过 npm run dev / npm start 访问时走同源 /api；如果页面被其它静态服务器打开，
// 会自动探测本机 3001 后端，避免出现“登录失败”却不知道后端没连上的情况
export const LOGIN_PAGE = '/login.html'

let resolvedBase = undefined // undefined 未探测；'' 同源；'http://host:3001' 直连；null 不可用

async function probe(base) {
  try {
    const res = await fetch(base + '/api/health', { credentials: 'include' })
    if (!res.ok) return false
    const data = await res.json().catch(() => null)
    return !!data && data.service === 'digital-twin-site'
  } catch {
    return false
  }
}

export async function resolveApiBase({ force = false } = {}) {
  if (!force && resolvedBase !== undefined) return resolvedBase
  if (await probe('')) {
    resolvedBase = ''
    return resolvedBase
  }
  if (location.protocol.startsWith('http')) {
    const host = location.hostname || 'localhost'
    const candidates = [`http://${host}:3001`, 'http://localhost:3001', 'http://127.0.0.1:3001']
    for (const base of [...new Set(candidates)]) {
      if (await probe(base)) {
        resolvedBase = base
        return resolvedBase
      }
    }
  }
  resolvedBase = null
  return null
}

export function getApiBase() {
  return typeof resolvedBase === 'string' ? resolvedBase : ''
}

export function apiUrl(path) {
  if (/^https?:\/\//i.test(path)) return path
  return getApiBase() + path
}

export async function fetchMe() {
  const base = await resolveApiBase()
  if (base === null) return null
  try {
    const res = await fetch(apiUrl('/api/auth/me'), { credentials: 'include' })
    if (!res.ok) return null
    const data = await res.json()
    return data?.user || null
  } catch {
    return null
  }
}

export async function logout() {
  try {
    await fetch(apiUrl('/api/auth/logout'), { method: 'POST', credentials: 'include' })
  } catch {}
  location.replace(LOGIN_PAGE)
}

export function redirectByRole(user) {
  if (!user) {
    location.replace(LOGIN_PAGE)
    return
  }
  location.replace(user.role === 'admin' ? '/admin/' : '/')
}

// 前端左上角品牌条右侧的账号区
export function setupAccountBar(user) {
  const nameEl = document.getElementById('account-name')
  const roleEl = document.getElementById('account-role')
  const adminLink = document.getElementById('account-admin-link')
  const logoutBtn = document.getElementById('account-logout')
  if (nameEl) nameEl.textContent = user.displayName || user.username || '用户'
  if (roleEl) roleEl.textContent = user.role === 'admin' ? '管理员' : '普通用户'
  if (adminLink) adminLink.hidden = user.role !== 'admin'
  if (logoutBtn) logoutBtn.addEventListener('click', () => logout())
}
