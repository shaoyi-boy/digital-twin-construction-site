// 一键同时启动后端（3001）与 Vite 前端（5301），启动完成后自动打开登录页
import { spawn } from 'node:child_process'

const isWin = process.platform === 'win32'
const children = []

const HEALTH_URLS = [
  { origin: 'http://localhost:5301', login: 'http://localhost:5301/login.html' },
  { origin: 'http://localhost:3001', login: 'http://localhost:3001/login.html' },
]

async function healthy(origin) {
  try {
    const res = await fetch(origin + '/api/health', { signal: AbortSignal.timeout(900) })
    if (!res.ok) return false
    const data = await res.json().catch(() => null)
    return !!data && data.service === 'digital-twin-site'
  } catch {
    return false
  }
}

function openBrowser(url) {
  if (process.env.SITE_NO_OPEN === '1') return
  try {
    if (isWin) {
      spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref()
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { stdio: 'ignore', detached: true }).unref()
    } else {
      spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref()
    }
  } catch {}
}

function run(name, cmd) {
  const child = spawn(cmd, { stdio: 'inherit', shell: true })
  child.on('exit', (code) => {
    if (code && code !== 0) console.error(`[${name}] 已退出，退出码 ${code}`)
  })
  children.push(child)
  return child
}

function shutdown() {
  for (const child of children) {
    if (!child.pid) continue
    try {
      if (isWin) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      else child.kill('SIGTERM')
    } catch {}
  }
  setTimeout(() => process.exit(0), 300)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

async function main() {
  // 已经启动过就不用重复起服务，直接把页面打开
  for (const item of HEALTH_URLS) {
    if (await healthy(item.origin)) {
      console.log(`[launch] 服务已在运行，直接打开：${item.login}`)
      openBrowser(item.login)
      return
    }
  }

  run('server', 'node server/index.js')
  run('vite', 'npx vite')

  const startedAt = Date.now()
  const deadline = startedAt + 30000
  let backendReady = false
  while (Date.now() < deadline) {
    // 开发模式优先打开 Vite 的 5301；若 Vite 异常，再回退到后端托管的 3001
    if (await healthy(HEALTH_URLS[0].origin)) {
      console.log(`[launch] 启动完成，已打开浏览器：${HEALTH_URLS[0].login}`)
      openBrowser(HEALTH_URLS[0].login)
      return
    }
    if (await healthy(HEALTH_URLS[1].origin)) backendReady = true
    if (backendReady && Date.now() - startedAt > 8000) {
      console.log(`[launch] 前端开发服务未就绪，改用后端页面：${HEALTH_URLS[1].login}`)
      openBrowser(HEALTH_URLS[1].login)
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 350))
  }
  console.warn('[launch] 等待服务就绪超时，请手动打开 http://localhost:5301/login.html')
}

main()
