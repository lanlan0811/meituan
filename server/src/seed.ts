import type { ReviewItem, StoreRow, SyncLogEntry, TrendSeries } from '../../shared/domain'
import {
  CANCEL_REASONS,
  DAY_META,
  KPIS,
  PENDING_TODAY,
  PRICE_ROWS,
  PRICE_STORES,
  PRICE_STORE_NOS,
  PRODUCTS,
  RATING_DIST,
  RATING_SUMMARY,
  REPLY_TEMPLATES,
  REVIEWS_PENDING,
  REVIEWS_REPLIED,
  REVIEW_REASONS,
  STORES,
  capacityFor,
  capacityStats,
} from '../../shared/seed'
import { addDays, formatDateCN, isoDate, weekdayCN } from './config'
import type { Snapshots } from './snapshots'

/** 近 14 天核销额（元），与设计稿折线形状一致 */
const TREND_14 = [
  26500, 25900, 27800, 30400, 33800, 35200, 27400, 27100, 28600, 30100, 31000, 34900, 35300, 31300,
]

/** 近 30 天核销额（元） */
const TREND_30 = [
  24800, 25600, 26100, 27300, 28900, 31200, 33100, 26900, 26200, 25800, 27100, 28400, 30200, 32600,
  34800, 27600, 26800, 26400, 27700, 29100, 30900, 33300, 35600, 28100, 27200, 26900, 28200, 29800,
  31600, 34100,
]

/** 不同时间范围按 KPI 总额等比折算门店明细，避免「切了范围数字不动」 */
const RANGE_SCALE = {
  today: 32180 / 218240,
  '7d': 1,
  '30d': 892460 / 218240,
} as const

function buildTrend(values: number[], today: Date): TrendSeries {
  const points = values.map((value, index) => {
    const date = addDays(today, index - (values.length - 1))
    return { date: isoDate(date), value }
  })
  const weekendDates = points
    .filter((point) => {
      const day = new Date(`${point.date}T00:00:00`).getDay()
      return day === 0 || day === 6
    })
    .map((point) => point.date)
  return { points, weekendDates }
}

function scaledStores(range: 'today' | '7d' | '30d'): StoreRow[] {
  const scale = RANGE_SCALE[range]
  return STORES.map((store) => ({
    ...store,
    revenue: Math.round(store.revenue * scale),
    exposure: Math.round(store.exposure * scale),
    visits: Math.round(store.visits * scale),
  }))
}

function rangeSub(range: 'today' | '7d' | '30d', today: Date): string {
  if (range === 'today') return `${formatDateCN(today)} · 5 家门店 · 数据每 5 分钟同步`
  if (range === '7d') {
    return `${formatDateCN(addDays(today, -6))} – ${formatDateCN(today)} · 5 家门店 · 数据每 5 分钟同步`
  }
  return `${formatDateCN(addDays(today, -29))} – ${formatDateCN(today)} · 5 家门店 · 数据每 5 分钟同步`
}

function buildSyncLog(now: Date): SyncLogEntry[] {
  const hhmm = (date: Date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  return [
    { at: hhmm(now), text: '5 家门店全部同步成功，耗时 12 秒', ok: true },
    {
      at: hhmm(addDays(now, 0)),
      text: '罗湖口岸店失败：美团返回「门店未授权」',
      ok: false,
    },
    { at: '09:10', text: '5 家门店全部同步成功，耗时 11 秒', ok: true },
    { at: '昨天 18:20', text: '新增 2 条评价、7 笔核销', ok: true },
  ]
}

/**
 * 用演示数据重建全部快照（mock 数据源）。
 * merchant-web 数据源下不会调用这里，快照由采集器写入。
 */
export function seedMockSnapshots(snapshots: Snapshots, now = new Date()): void {
  const at = now.toISOString()

  snapshots.put('stores', STORES, at)
  snapshots.put(
    'stores:settings',
    {
      businessHours: '09:00 – 20:00',
      cutOffMinutes: 60,
      alertBadReview: true,
      followBasePrice: false,
    },
    at,
  )
  snapshots.put('stores:log', buildSyncLog(now), at)

  const stores7d = scaledStores('7d')
  for (const range of ['today', '7d', '30d'] as const) {
    snapshots.put(
      `overview:${range}`,
      { sub: rangeSub(range, now), kpis: KPIS[range], stores: scaledStores(range) },
      at,
    )
  }
  void stores7d

  snapshots.put('trend:14', buildTrend(TREND_14, now), at)
  snapshots.put('trend:30', buildTrend(TREND_30, now), at)

  for (const offset of [-1, 0, 1] as const) {
    const day = addDays(now, offset)
    const capacity = capacityFor(offset)
    const stats = capacityStats(capacity)
    // 待确认总数用「当日真实待确认数」，列表只展示最近的 5 条样本
    const pendingTotal = DAY_META[offset].pending
    snapshots.put(
      `schedule:${offset}`,
      {
        label: formatDateCN(day),
        weekday: weekdayCN(day),
        capacity,
        pending: offset === 0 ? PENDING_TODAY : [],
        pendingTotal,
        cancelReasons: offset === 0 ? CANCEL_REASONS : [],
        stats: {
          used: stats.used,
          total: stats.total,
          pending: pendingTotal,
          fullSlots: stats.fullSlots,
          arrivalRate: 92,
        },
      },
      at,
    )
  }

  const pending: ReviewItem[] = REVIEWS_PENDING
  const replied: ReviewItem[] = REVIEWS_REPLIED
  snapshots.put('reviews:pending', pending, at)
  snapshots.put('reviews:replied', replied, at)
  snapshots.put(
    'reviews:meta',
    {
      summary: RATING_SUMMARY,
      dist: RATING_DIST,
      reasons: REVIEW_REASONS,
    },
    at,
  )

  snapshots.put('products', PRODUCTS, at)
  snapshots.put(
    'prices',
    { stores: PRICE_STORES, storeNos: PRICE_STORE_NOS, rows: PRICE_ROWS },
    at,
  )
}

/** 回复模板不落快照：它是前端静态资源，跟数据源无关 */
export const DEMO_REPLY_TEMPLATES = REPLY_TEMPLATES
