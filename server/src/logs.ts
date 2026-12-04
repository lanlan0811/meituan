import fs from 'node:fs'
import path from 'node:path'

/**
 * 极简文件日志。
 *
 * 桌面端交付后，甲方说「打不开/同步不了」时唯一的排查依据就是日志，
 * 所以这里不做花活：一行一条、按天切分、写到 `<dataDir>/logs/server-YYYY-MM-DD.log`，
 * 同时把 error 级别回显到 stderr（Electron 主进程会把它收进 desktop 日志）。
 */
let currentFile: string | null = null
let stream: fs.WriteStream | null = null

export function logDirOf(dataDir: string): string {
  return path.join(dataDir, 'logs')
}

export function currentLogFile(): string | null {
  return currentFile
}

/** 初始化按天切分的文件日志；返回日志文件路径（/api/diagnostics 会展示） */
export function initFileLogger(dataDir: string, scope = 'server'): string {
  const dir = logDirOf(dataDir)
  fs.mkdirSync(dir, { recursive: true })
  const day = new Date().toISOString().slice(0, 10)
  currentFile = path.join(dir, `${scope}-${day}.log`)
  stream = fs.createWriteStream(currentFile, { flags: 'a' })
  stream.on('error', () => {
    // 磁盘满/权限问题不能让后端崩，退化成只写 stderr
    stream = null
  })
  return currentFile
}

export function closeFileLogger(): void {
  stream?.end()
  stream = null
}

export function logLine(level: 'info' | 'warn' | 'error', message: string, extra?: unknown): void {
  const suffix = extra === undefined ? '' : ` ${serialize(extra)}`
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${message}${suffix}\n`
  if (stream) stream.write(line)
  if (level === 'error') process.stderr.write(line)
}

function serialize(value: unknown): string {
  try {
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    return text.length > 4000 ? `${text.slice(0, 4000)}…` : text
  } catch {
    return String(value)
  }
}
