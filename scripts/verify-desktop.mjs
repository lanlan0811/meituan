// 用 Node 拉起 Electron 跑验收：顺手清掉 ELECTRON_RUN_AS_NODE，
// 否则某些 AI/CI 环境里 electron.exe 会退化成普通 Node，拿不到 BrowserWindow。
// 用法：pnpm verify:desktop
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'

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

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(electronPath, ['scripts/verify-electron.cjs'], { stdio: 'inherit', env })
child.on('exit', (code) => process.exit(code ?? 1))
