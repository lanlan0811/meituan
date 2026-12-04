/**
 * 按门店筛选时的纯计算：
 * - 单店 KPI 卡（只从门店行已有的指标推导，不碰账户级数字）
 * - 缺门店汇总快照时，用筛选后的评价列表兜底
 *
 * 单独成文件是为了能脱离 Fastify/Playwright 直接单测。
 */
import type { KpiItem, RangeKey, ReviewItem, StoreRow } from '../../shared/domain'
import type { StoreReviewMeta } from './snapshots'

export const RANGE_LABELS: Record<RangeKey, string> = {
  today: '今日',
  '7d': '近 7 天',
  '30d': '近 30 天',
}

const yuan = (value: number) => `¥${Math.round(value).toLocaleString('zh-CN')}`

/** 与总览采集器一致的「万」口径 */
const cn = (value: number) =>
  value >= 10_000 ? `${(value / 10_000).toFixed(1)}万` : value.toLocaleString('zh-CN')

const count = (value?: number) => (typeof value === 'number' ? value.toLocaleString('zh-CN') : '—')

/** 单店 4 张 KPI：核销额 / 到店核销 / 曝光人数 / 门店评分 */
export function buildStoreKpis(row: StoreRow, rangeLabel: string): KpiItem[] {
  return [
    {
      label: '核销额',
      value: yuan(row.revenue),
      note: `${rangeLabel} · 已核销 ${count(row.redeemedCount)} 张`,
    },
    {
      label: '到店核销',
      value: count(row.redeemedCount),
      unit: '张',
      note: `待使用 ${count(row.pendingCount)} 张 · 退款 ${count(row.refundedCount)} 张`,
    },
    {
      label: '曝光人数',
      value: cn(row.exposure),
      unit: '人',
      note: `访问 ${row.visits.toLocaleString('zh-CN')} 人 · 曝光访问率 ${row.ctr.toFixed(2)}%`,
    },
    {
      label: '门店评分',
      value: row.rating > 0 ? row.rating.toFixed(2) : '—',
      note: '美团展示口径',
    },
  ]
}

/** 该时间范围没有门店维度指标时的占位卡（不混账户级数字） */
export function placeholderKpis(note: string): KpiItem[] {
  return ['核销额', '到店核销', '曝光人数', '门店评分'].map((label) => ({
    label,
    value: '—',
    note,
  }))
}

/**
 * 旧快照没有按店汇总时的兜底：全部从筛选后的评价列表算，
 * 保证「列表」和「汇总」是同一口径（不拿账户级汇总冒充单店）。
 */
export function summarizeReviewItems(items: ReviewItem[]): StoreReviewMeta {
  const total = items.length
  const score =
    total > 0
      ? Math.round((items.reduce((sum, item) => sum + item.rating, 0) / total) * 100) / 100
      : 0
  const replied = items.filter((item) => Boolean(item.reply)).length
  const dist = [5, 4, 3, 2, 1].map((star) => ({
    star,
    count: items.filter((item) => Math.round(item.rating) === star).length,
  }))
  return {
    summary: {
      score,
      total,
      bad: items.filter((item) => item.rating <= 2).length,
      replied,
      replyRate: total > 0 ? Math.round((replied / total) * 100) : 0,
    },
    dist,
    reasons: [],
  }
}
