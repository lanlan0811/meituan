import { homedir } from 'node:os'
import path from 'node:path'

export type DataSourceMode = 'mock' | 'merchant-web'

const isWindows = process.platform === 'win32'

function defaultDataDir(): string {
  const base = isWindows
    ? process.env.LOCALAPPDATA ?? path.join(homedir(), 'AppData', 'Local')
    : path.join(homedir(), '.local', 'share')
  return path.join(base, 'dental-ops')
}

export interface ServerConfig {
  host: string
  port: number
  dataDir: string
  dataSource: DataSourceMode
  adapterVersion: string
  /** 采集间隔（分钟） */
  syncIntervalMin: number
  /** 会话保活间隔（分钟） */
  keepAliveMin: number
  merchantHeadful: boolean
  /** 已开调试端口的 Edge，直接连上去复用登录态 */
  merchantCdpUrl?: string
  /** 启动时把已登录的浏览器会话直接接管（联调/演示用） */
  merchantAutoAdopt?: boolean
  merchantChannel: string
  loginUrl: string
  allowedOrigins: string[]
}

export function loadConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    host: process.env.HOST ?? '127.0.0.1',
    port: Number(process.env.PORT ?? 8787),
    dataDir: process.env.DATA_DIR ?? defaultDataDir(),
    dataSource: process.env.DATA_SOURCE === 'merchant-web' ? 'merchant-web' : 'mock',
    adapterVersion: '0.1.0',
    syncIntervalMin: Number(process.env.SYNC_INTERVAL_MIN ?? 15),
    keepAliveMin: Number(process.env.KEEPALIVE_MIN ?? 5),
    merchantHeadful: process.env.MERCHANT_HEADFUL !== '0',
    merchantCdpUrl: process.env.MERCHANT_CDP_URL || undefined,
    merchantAutoAdopt: process.env.MERCHANT_AUTO_ADOPT === '1',
    merchantChannel: process.env.MERCHANT_BROWSER_CHANNEL ?? 'msedge',
    loginUrl: process.env.MERCHANT_LOGIN_URL ?? 'https://e.dianping.com/app/merchant-platform',
    allowedOrigins: [
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://localhost:4173',
      'http://127.0.0.1:4173',
      'app://local',
    ],
    ...overrides,
  }
}

export const nowIso = () => new Date().toISOString()

export function formatDateCN(date: Date): string {
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

export function weekdayCN(date: Date): string {
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()] ?? ''
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

export function isoDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}
