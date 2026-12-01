import { homedir } from 'node:os'
import path from 'node:path'

export type DataSourceMode = 'mock' | 'merchant-web'

const isWindows = process.platform === 'win32'

function appDataBase(): string {
  return isWindows
    ? process.env.LOCALAPPDATA ?? path.join(homedir(), 'AppData', 'Local')
    : path.join(homedir(), '.local', 'share')
}

/**
 * 默认数据目录按数据源隔离：
 * - `merchant-web`（真实采集）用 `dental-ops/` 根目录，浏览器 profile 与登录态都在这里；
 * - `mock` 用 `dental-ops/mock/`：mock 的定时同步会拿 shared/seed 整表重建快照，
 *   和真实采集的库放一起会直接把真实数据盖掉（曾经就这样丢掉过一次真实快照）。
 * 显式传 `DATA_DIR` 时以它为准（验收脚本用 `.data-verify` 隔离）。
 */
export function defaultDataDir(dataSource: DataSourceMode): string {
  const base = path.join(appDataBase(), 'dental-ops')
  return dataSource === 'mock' ? path.join(base, 'mock') : base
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

/** 环境变量里的空字符串（`DATA_DIR=`）要当成「没设置」，否则会拿着 '' 去 mkdir 直接崩 */
function envText(name: string): string | undefined {
  const raw = process.env[name]
  if (raw === undefined) return undefined
  const trimmed = raw.trim()
  return trimmed ? trimmed : undefined
}

function envNumber(name: string, fallback: number): number {
  const text = envText(name)
  if (text === undefined) return fallback
  const value = Number(text)
  return Number.isFinite(value) ? value : fallback
}

export function loadConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const dataSource: DataSourceMode = envText('DATA_SOURCE') === 'merchant-web' ? 'merchant-web' : 'mock'
  return {
    host: envText('HOST') ?? '127.0.0.1',
    port: envNumber('PORT', 8787),
    dataDir: envText('DATA_DIR') ?? defaultDataDir(dataSource),
    dataSource,
    adapterVersion: '0.1.0',
    syncIntervalMin: envNumber('SYNC_INTERVAL_MIN', 15),
    keepAliveMin: envNumber('KEEPALIVE_MIN', 5),
    merchantHeadful: envText('MERCHANT_HEADFUL') !== '0',
    merchantCdpUrl: envText('MERCHANT_CDP_URL'),
    merchantAutoAdopt: envText('MERCHANT_AUTO_ADOPT') === '1',
    merchantChannel: envText('MERCHANT_BROWSER_CHANNEL') ?? 'msedge',
    loginUrl: envText('MERCHANT_LOGIN_URL') ?? 'https://e.dianping.com/app/merchant-platform',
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
