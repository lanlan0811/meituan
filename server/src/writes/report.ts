import type { RangeKey } from '../../../shared/domain'
import type { WriteContext } from './types'
import { optionalSnapshot } from './util'

export const RANGE_TEXT: Record<RangeKey, string> = {
  today: '今日',
  '7d': '近 7 天',
  '30d': '近 30 天',
}

const HEADER = [
  '门店',
  '店号',
  '区域',
  '评分',
  '曝光人数',
  '曝光访问率(%)',
  '访问人数',
  '核销额(元)',
  '已核销券',
  '待使用券',
  '已退款券',
]

/**
 * 总览报表 CSV（带 BOM，Excel 直接打开不乱码）。
 * 导出不改变任何状态：不审计、无撤销语义。
 */
export function overviewCsv(ctx: WriteContext, query: { range: RangeKey; storeId?: string }): string {
  const overview = optionalSnapshot(ctx, `overview:${query.range}`)
  const stores = optionalSnapshot(ctx, 'stores') ?? []
  const source = overview?.stores?.length ? overview.stores : stores
  const rows = query.storeId ? source.filter((row) => row.id === query.storeId) : source

  const lines = [HEADER.join(',')]
  for (const row of rows) {
    lines.push(
      [
        row.name,
        row.storeNo,
        row.district || '—',
        row.rating.toFixed(2),
        String(row.exposure),
        row.ctr.toFixed(2),
        String(row.visits),
        String(Math.round(row.revenue)),
        String(row.redeemedCount ?? 0),
        String(row.pendingCount ?? 0),
        String(row.refundedCount ?? 0),
      ]
        .map(csvCell)
        .join(','),
    )
  }
  return `\uFEFF${lines.join('\r\n')}`
}

export function overviewCsvName(range: RangeKey, at = new Date()): string {
  const y = at.getFullYear()
  const m = String(at.getMonth() + 1).padStart(2, '0')
  const d = String(at.getDate()).padStart(2, '0')
  return `overview-${range}-${y}${m}${d}.csv`
}

function csvCell(value: string): string {
  if (!/[",\r\n]/.test(value)) return value
  return `"${value.replace(/"/g, '""')}"`
}
