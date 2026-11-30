// 用 Node 拉起 Electron 跑验收：先确保后端 API 与构建产物就绪，
// 并清掉 ELECTRON_RUN_AS_NODE（某些 AI/CI 环境会设，导致 electron.exe 退化成 Node）。
// 用法：pnpm verify:desktop
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { ensureApi } from './lib/runtime.mjs'

const require = createRequire(import.meta.url)

let electronPath
try {
  electronPath = require('electron')
} catch {
  electronPath = undefined
}
if (!electronPath || typeof electronPath !== 'string' || !existsSync(electronPath)) {
  const fallback = 'node_modules/electron/dist/electron.exe'
  electronPath = existsSync(fallback) ? fallback : undefined
}
if (!electronPath) {
  console.error('没找到 electron 可执行文件：先 pnpm install，必要时用 npmmirror 补下载（见 README）')
  process.exit(1)
}

const api = await ensureApi(8787)
// 从「未登录」开始，确保 Electron 里也走一遍登录页 → 进入系统
await fetch('http://127.0.0.1:8787/api/auth/logout', { method: 'POST' }).catch(() => undefined)

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(electronPath, ['scripts/verify-electron.cjs'], { stdio: 'inherit', env })
child.on('exit', (code) => {
  api.stop()
  process.exit(code ?? 1)
})
