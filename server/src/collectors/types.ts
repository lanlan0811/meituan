import type { Page } from 'playwright-core'
import type { SnapshotKey } from '../snapshots'
import type { SyncModule } from '../sync'

export interface CollectorContext {
  page: Page
  module: SyncModule
  /** 采集时刻（写 active snapshot 用） */
  now: Date
}

export interface RawCapture {
  module: SyncModule
  url: string
  method: string
  status: number
  body: string
  sha256: string
  schemaHash: string
  collectedAt: string
}

export interface CollectorOutput {
  snapshots: Array<{ key: SnapshotKey; value: unknown }>
  raw: RawCapture[]
  warnings: string[]
}

export interface Collector {
  module: SyncModule
  /** 经营宝后台页面路径（M0 校准） */
  pagePath: string
  description: string
  /** M0 之前为 false：同步时明确报「未实现」，不静默造数据 */
  implemented: boolean
  collect(context: CollectorContext): Promise<CollectorOutput>
}

export interface CaptureSpec {
  /** 匹配响应的 URL */
  urlPattern: RegExp
  /** 触发请求的页面动作（切 tab、选日期等）；不传则只等待已发出的请求 */
  action?: () => Promise<void>
  timeoutMs?: number
}

export class CaptureTimeoutError extends Error {
  constructor(readonly pattern: RegExp, readonly timeoutMs: number) {
    super(`等待响应超时（${timeoutMs}ms）：${pattern}`)
    this.name = 'CaptureTimeoutError'
  }
}
