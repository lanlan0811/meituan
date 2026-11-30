// 一条命令同时起后端 API 与 Web 开发服务器（Windows / macOS 通用）
import { spawn } from 'node:child_process'

const children = [
  spawn(process.execPath, ['server/node_modules/tsx/dist/cli.mjs', 'server/src/index.ts'], {
    stdio: 'inherit',
    env: { ...process.env, DATA_SOURCE: process.env.DATA_SOURCE ?? 'mock' },
  }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' }),
]

let stopping = false
const stop = (code = 0) => {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill()
  process.exit(code)
}

process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
for (const child of children) {
  child.on('exit', (code) => {
    if (code && code !== 0) stop(code)
  })
}
