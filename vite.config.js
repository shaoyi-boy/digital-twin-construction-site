import { defineConfig } from 'vite'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  // 开发服务器：局域网可访问，方便手机/平板同步看大屏效果
  // /api 与 /socket.io 代理到本地后端（server/index.js，默认 3001）
  server: {
    host: true,
    // 5173 在部分 Windows 机器上会落在系统保留端口段里（EACCES），换到 5301
    port: 5301,
    strictPort: false,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://localhost:3001',
        ws: true,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    // 产物放 static/，目录文件被系统进程临时占用时也能直接覆盖构建
    assetsDir: 'static',
    emptyOutDir: false,
    // three.js 本身就有 600KB+，调高阈值免得构建时刷警告
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      // 三个页面入口：三维前端、统一登录页、管理后台
      input: {
        main: resolve(root, 'index.html'),
        login: resolve(root, 'login.html'),
        admin: resolve(root, 'admin/index.html'),
      },
      output: {
        // Vite 8 底层换成了 rolldown，manualChunks 只能是函数写法
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three'
          return null
        },
      },
    },
  },
})
