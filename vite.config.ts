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
 * 每次请求重新解析令牌，后端换数据目录/换令牌不用重新构建。
 */

/** 后端地址：与 `src/data/client.ts` 的默认值一致；后端换端口时用 API_BASE_URL 覆盖 */
const API_BASE = (process.env.API_BASE_URL ?? process.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8787').replace(
  /\/$/,
  '',
)

/** 兜底目录：只在后端没起来时用，顺序与 server/src/config.ts 的数据目录规则一致 */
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

/**
 * 以「正在运行的后端」为准：`/api/health` 免令牌，返回的 `dbPath` 就是后端实际用的
 * 数据目录，`api-token` 与 `app.db` 同目录。按目录猜会串——mock 用
 * `dental-ops/mock`、真实通道用 `dental-ops`，各有一份令牌。
 */
async function readTokenFromHealth(): Promise<string> {
  try {
    const response = await fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout(1500) })
    if (!response.ok) return ''
    const health = (await response.json()) as { dbPath?: unknown }
    if (typeof health.dbPath !== 'string') return ''
    return fs.readFileSync(path.join(path.dirname(health.dbPath), 'api-token'), 'utf8').trim()
  } catch {
    return ''
  }
}

function readTokenFromFiles(): string {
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

async function resolveApiToken(): Promise<string> {
  const fromEnv = process.env.API_TOKEN?.trim()
  if (fromEnv) return fromEnv
  return (await readTokenFromHealth()) || readTokenFromFiles()
}

function injectToken(html: string, token: string): string {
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
    async transformIndexHtml(html) {
      return injectToken(html, await resolveApiToken())
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split('?')[0]
        if (url !== '/' && url !== '/index.html') return next()
        // 中间件不是 async 也能挂 Promise：失败就交回静态服务（dist 还没 build 时）
        void (async () => {
          try {
            const [html, token] = await Promise.all([
              fs.promises.readFile(path.resolve('dist', 'index.html'), 'utf8'),
              resolveApiToken(),
            ])
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.setHeader('Cache-Control', 'no-store')
            res.end(injectToken(html, token))
          } catch {
            next()
          }
        })()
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
