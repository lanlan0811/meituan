import type {
  CapacityRow,
  KpiItem,
  PendingAppointment,
  PriceRow,
  ProductItem,
  ReviewItem,
  ReviewSummary,
  StoreRow,
  StoreSettings,
  SyncLogEntry,
  TrendSeries,
} from '../../shared/domain'
import type { Db } from './db'

export interface OverviewSnapshot {
  sub: string
  kpis: KpiItem[]
  stores: StoreRow[]
}

/** 趋势快照：账户级序列 + 可选的按门店序列（真实通道暂无） */
export interface TrendSnapshot extends TrendSeries {
  byStore?: Record<string, TrendSeries>
}

export interface ScheduleSnapshot {
  label: string
  weekday: string
  capacity: CapacityRow[]
  pending: PendingAppointment[]
  pendingTotal: number
  cancelReasons: Array<{ label: string; value: number }>
  stats: { used: number; total: number; pending: number; fullSlots: number; arrivalRate: number }
}

export interface StoreReviewMeta {
  summary: ReviewSummary
  dist: Array<{ star: number; count: number }>
  reasons: Array<{ label: string; value: number }>
}

export interface ReviewsMetaSnapshot extends StoreReviewMeta {
  /** 按门店 id 的汇总；旧快照没有时 API 用评价列表兜底 */
  byStore?: Record<string, StoreReviewMeta>
}

export interface PricesSnapshot {
  stores: string[]
  storeNos: string[]
  rows: PriceRow[]
}

export interface SnapshotMap {
  stores: StoreRow[]
  'stores:settings': StoreSettings
  'stores:log': SyncLogEntry[]
  'overview:today': OverviewSnapshot
  'overview:7d': OverviewSnapshot
  'overview:30d': OverviewSnapshot
  'trend:14': TrendSnapshot
  'trend:30': TrendSnapshot
  'schedule:-1': ScheduleSnapshot
  'schedule:0': ScheduleSnapshot
  'schedule:1': ScheduleSnapshot
  'reviews:pending': ReviewItem[]
  'reviews:replied': ReviewItem[]
  'reviews:meta': ReviewsMetaSnapshot
  products: ProductItem[]
  prices: PricesSnapshot
}

export type SnapshotKey = keyof SnapshotMap

const PREFIX = 'snapshot:'

/** 只读/写模块快照；模块名与 key 拼成 `snapshot:<key>` */
export class Snapshots {
  constructor(private readonly db: Db) {}

  put<K extends SnapshotKey>(key: K, value: SnapshotMap[K], at = new Date().toISOString()): string {
    return this.db.setRaw(`${PREFIX}${key}`, value, at)
  }

  get<K extends SnapshotKey>(key: K): { value: SnapshotMap[K]; updatedAt: string } | null {
    return this.db.getRaw<SnapshotMap[K]>(`${PREFIX}${key}`)
  }

  require<K extends SnapshotKey>(key: K): { value: SnapshotMap[K]; updatedAt: string } {
    const hit = this.get(key)
    if (!hit) throw new SnapshotsMissingError(key)
    return hit
  }

  timestamps(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const row of this.db.listKeys(PREFIX)) {
      out[row.key.slice(PREFIX.length)] = row.updatedAt
    }
    return out
  }

  clearAll(): void {
    this.db.deletePrefix(PREFIX)
  }
}

export class SnapshotsMissingError extends Error {
  constructor(readonly key: string) {
    super(`快照缺失：${key}（先点一次同步，或等定时同步完成）`)
    this.name = 'SnapshotsMissingError'
  }
}
