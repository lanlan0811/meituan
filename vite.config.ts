import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * 把本地 API 令牌注入成 `<meta name="api-token">`。
 *
 * 后端所有 `/api/*`（除 `/api/health`）都要求令牌，渲染层从 meta 里读它。
 * - dev：`transformIndexHtml` 每个请求都跑一遍；
 * - preview：预览服务器只是静态服务，不跑 transformIndexHtml，所以自己改写 index.html。
 * 每次请求现读文件，后端换令牌不用重新构建。
 */
function tokenFileCandidates(): string[] {
  const list: string[] = []
  if (process.env.API_TOKEN_FILE) list.push(process.env.API_TOKEN_FILE)
  if (process.env.DATA_DIR) list.push(path.join(process.env.DATA_DIR, 'api-token'))
  list.push(path.join('.data-verify', 'api-token'))
  const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local')
  list.push(path.join(base, 'dental-ops', 'api-token'))
  list.push(path.join(base, 'dental-ops', 'mock', 'api-token'))
  return list
}

function readApiToken(): string {
  for (const file of tokenFileCandidates()) {
    try {
      const token = fs.readFileSync(file, 'utf8').trim()
      if (token) return token
    } catch {
      // 下一个候选
    }
  }
  return ''
}

function injectToken(html: string): string {
  const token = readApiToken()
  if (!token) return html
  // 幂等：先删掉可能存在的旧 meta（否则浏览器读到的是第一个=过期令牌）
  const cleaned = html.replace(/\s*<meta name="api-token"[^>]*>/gi, '')
  const meta = `  <meta name="api-token" content="${token}" />\n</head>`
  return cleaned.includes('</head>') ? cleaned.replace('</head>', meta) : cleaned
}

function apiTokenPlugin(): Plugin {
  return {
    name: 'dental-ops:api-token',
    // 只在 dev / preview 生效：`vite build` 要是也注入，令牌会被烤进产物（既过期又泄漏）
    apply: 'serve',
    transformIndexHtml: (html) => injectToken(html),
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split('?')[0]
        if (url !== '/' && url !== '/index.html') return next()
        fs.readFile(path.resolve('dist', 'index.html'), 'utf8', (error, html) => {
          if (error) return next()
          res.setHeader('Content-Type', 'text/html; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(injectToken(html))
        })
      })
    },
  }
}

// 渲染层同时服务两种运行方式：
// - Web：`pnpm dev`（http://localhost:5173），用于真机浏览器验证
// - 桌面：Electron 加载 `dist/index.html`，因此 base 必须用相对路径
export default defineConfig({
  plugins: [react(), apiTokenPlugin()],
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
  },
})
