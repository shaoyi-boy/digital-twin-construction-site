import { fetchMe, redirectByRole, resolveApiBase, apiUrl } from './session.js'

const form = document.getElementById('login-form')
const usernameEl = document.getElementById('login-username')
const passwordEl = document.getElementById('login-password')
const errorEl = document.getElementById('login-error')
const bannerEl = document.getElementById('service-banner')
const submitBtn = document.getElementById('login-submit')

function showError(message) {
  errorEl.textContent = message
  errorEl.hidden = false
}

function clearError() {
  errorEl.hidden = true
  errorEl.textContent = ''
}

function showServiceBanner() {
  const standardEntry = ['5301', '3001'].includes(location.port)
  const previewTip = standardEntry
    ? ''
    : ' 当前页面看起来是编辑器的静态预览（如 5500 端口 Live Server），请不要使用它，改用 <code>http://localhost:5301/login.html</code> 访问。'
  bannerEl.innerHTML =
    '未连接到后端服务，账号无法验证。请先在项目目录运行 <code>npm run dev</code>（或双击 <code>start-dev.cmd</code> / 运行 <code>npm start</code>），然后重新点击登录。' +
    previewTip +
    `<span>当前页面地址：${location.origin}${location.pathname}</span>`
  bannerEl.hidden = false
}

function hideServiceBanner() {
  bannerEl.hidden = true
  bannerEl.innerHTML = ''
}

function resetSubmitBtn() {
  submitBtn.disabled = false
  submitBtn.textContent = '登 录'
}

async function submitLogin(username, password) {
  clearError()
  const u = String(username || '').trim()
  const p = String(password || '')
  if (!u || !p) {
    showError('请输入账号和密码')
    return
  }
  submitBtn.disabled = true
  submitBtn.textContent = '正在登录…'

  // 每次登录前重新探测后端（兼容先开页面、后启动后端的情况）
  const base = await resolveApiBase({ force: true })
  if (base === null) {
    showServiceBanner()
    showError('未检测到后端服务，请先运行 npm run dev 或 npm start')
    resetSubmitBtn()
    return
  }
  hideServiceBanner()

  try {
    const res = await fetch(apiUrl('/api/auth/login'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: u, password: p }),
    })
    let data = null
    try { data = await res.json() } catch {}
    if (!res.ok) {
      let message = data?.error
      if (!message) {
        if (res.status >= 500) message = '后端服务响应异常，请稍后重试'
        else if (!data) message = `登录接口返回异常（HTTP ${res.status}），请确认通过 npm run dev 或 npm start 启动后访问`
        else message = '登录失败，请检查账号和密码后重试'
      }
      showError(message)
      resetSubmitBtn()
      return
    }
    redirectByRole(data?.user)
  } catch {
    showServiceBanner()
    showError('无法连接后端服务，请确认后端已启动后重试')
    resetSubmitBtn()
  }
}

form.addEventListener('submit', (e) => {
  e.preventDefault()
  submitLogin(usernameEl.value, passwordEl.value)
})

document.querySelectorAll('.demo-row').forEach((btn) => {
  btn.addEventListener('click', () => {
    usernameEl.value = btn.dataset.username || ''
    passwordEl.value = btn.dataset.password || ''
    submitLogin(usernameEl.value, passwordEl.value)
  })
})

for (const el of [usernameEl, passwordEl]) {
  el.addEventListener('input', clearError)
}

// 用编辑器 Live Server 等非标准端口打开时（如 5500），只要 5301 或 3001 服务在线，
// 自动跳转到正确的系统入口，避免后台模块加载失败
async function redirectFromPreviewOrigin() {
  if (['5301', '3001'].includes(location.port)) return false
  if (!location.protocol.startsWith('http')) return false
  const host = location.hostname || 'localhost'
  const candidates = [
    `${location.protocol}//${host}:5301`,
    `${location.protocol}//${host}:3001`,
    'http://localhost:5301',
    'http://localhost:3001',
  ]
  for (const origin of [...new Set(candidates)]) {
    try {
      const res = await fetch(origin + '/api/health', { credentials: 'include' })
      if (!res.ok) continue
      const data = await res.json().catch(() => null)
      if (data?.service === 'digital-twin-site') {
        location.replace(origin + '/login.html')
        return true
      }
    } catch {}
  }
  return false
}

// 页面加载时先探测后端：没连上直接提示，不让用户反复试密码
async function initLoginPage() {
  if (await redirectFromPreviewOrigin()) return
  const base = await resolveApiBase()
  if (base === null) {
    showServiceBanner()
    return
  }
  hideServiceBanner()
  const user = await fetchMe()
  if (user) redirectByRole(user)
}

initLoginPage()
