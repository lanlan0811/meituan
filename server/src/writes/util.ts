import type { ReviewItem, StoreRow } from '../../../shared/domain'
import { ApiError } from '../api-error'
import type { ReviewsMetaSnapshot } from '../snapshots'
import type { SnapshotKey, SnapshotMap } from '../snapshots'
import type { WriteContext } from './types'

/** 取快照；缺快照时按「该模块还没同步」处理（501，不落审计） */
export function requireSnapshot<K extends SnapshotKey>(ctx: WriteContext, key: K, message?: string): SnapshotMap[K] {
  const hit = ctx.snapshots.get(key)
  if (!hit) {
    throw new ApiError('NOT_SUPPORTED', message ?? `还没有「${key}」数据，请先同步一次再操作`)
  }
  return hit.value
}

export function optionalSnapshot<K extends SnapshotKey>(ctx: WriteContext, key: K): SnapshotMap[K] | undefined {
  return ctx.snapshots.get(key)?.value
}

export function storesOf(ctx: WriteContext): StoreRow[] {
  return optionalSnapshot(ctx, 'stores') ?? []
}

export function storeNameForId(ctx: WriteContext, storeId: string | undefined): string | undefined {
  if (!storeId) return undefined
  return storesOf(ctx).find((row) => row.id === storeId)?.name
}

export function storeIdForName(ctx: WriteContext, name: string | undefined): string | undefined {
  if (!name) return undefined
  return storesOf(ctx).find((row) => row.name === name)?.id
}

/** `MM-DD HH:mm`：回复落款用（与演示数据里的 `商家回复 · 11-29 19:10` 同格式） */
export function shortStamp(now = new Date()): string {
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  const hh = String(now.getHours()).padStart(2, '0')
  const mi = String(now.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

export function formatPrice(value: number): string {
  return `¥${value.toLocaleString('zh-CN')}`
}

/**
 * 回复一条评价后的 meta：
 * - 账户级 replied +1、replyRate 重算；
 * - 门店级（byStore）同样 +1。
 * 星级分布、差评数不变（回复不改变评分数）。
 */
export function bumpReplyMeta(
  meta: ReviewsMetaSnapshot | undefined,
  storeId: string | undefined,
): ReviewsMetaSnapshot | undefined {
  if (!meta) return undefined
  const bump = (summary: ReviewsMetaSnapshot['summary']): ReviewsMetaSnapshot['summary'] => {
    const replied = summary.replied + 1
    return {
      ...summary,
      replied,
      replyRate: summary.total > 0 ? Math.round((replied / summary.total) * 100) : 0,
    }
  }
  const next: ReviewsMetaSnapshot = { ...meta, summary: bump(meta.summary) }
  if (meta.byStore) {
    const byStore = { ...meta.byStore }
    if (storeId && byStore[storeId]) {
      byStore[storeId] = { ...byStore[storeId]!, summary: bump(byStore[storeId]!.summary) }
    }
    next.byStore = byStore
  }
  return next
}

/** 评价所属门店 id：新快照带 storeId；旧快照按名称回退 */
export function reviewStoreId(ctx: WriteContext, review: ReviewItem): string | undefined {
  return review.storeId ?? storeIdForName(ctx, review.store)
}

/** 生成同前缀的自增 id（p1..p6 → p7；m1..m6 → m7） */
export function nextId(prefix: string, existing: string[]): string {
  let max = 0
  for (const id of existing) {
    if (!id.startsWith(prefix)) continue
    const value = Number(id.slice(prefix.length))
    if (Number.isInteger(value) && value > max) max = value
  }
  return `${prefix}${max + 1}`
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
