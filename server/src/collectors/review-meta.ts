/**
 * 评价采集器的纯计算：把「门店评分排行」和已抓评价列表合成按门店汇总。
 * 真实通道不额外请求（排行本来就是按店返回的），也不把账户级汇总冒充单店。
 */
import type { ReviewItem } from '../../../shared/domain'
import type { StoreReviewMeta } from '../snapshots'

/** /comment/shoprank/shopranklist 的门店记录（字段按接口实际返回） */
export interface ShopRankRecord {
  shopIdStr?: string
  shopName?: string
  score5?: number
  score4?: number
  score3?: number
  score2?: number
  score1?: number
  score4Point5?: number
  score3Point5?: number
  score2Point5?: number
  score1Point5?: number
  score0Point5?: number
}

/** 排行记录 → 5/4/3/2/1 星分布（与账户口径同一套合并规则） */
export function distFromRankRecords(records: ShopRankRecord[]): Array<{ star: number; count: number }> {
  const bucket = (key: keyof ShopRankRecord) =>
    records.reduce((sum, record) => sum + Number(record[key] ?? 0), 0)
  return [
    { star: 5, count: bucket('score5') + bucket('score4Point5') },
    { star: 4, count: bucket('score4') + bucket('score3Point5') },
    { star: 3, count: bucket('score3') + bucket('score2Point5') },
    { star: 2, count: bucket('score2') + bucket('score1Point5') },
    { star: 1, count: bucket('score1') + bucket('score0Point5') },
  ]
}

function distFromItems(items: ReviewItem[]): Array<{ star: number; count: number }> {
  return [5, 4, 3, 2, 1].map((star) => ({
    star,
    count: items.filter((item) => Math.round(item.rating) === star).length,
  }))
}

/**
 * 门店汇总：
 * - 星级分布/总数/均分/差评数优先用排行（覆盖全量评价）；
 * - 回复数与回复率只能用已抓列表（排行没有回复字段），UI 会标「门店口径」；
 * - 排行缺失时全部退回评价列表，保持列表与汇总一致。
 */
export function buildStoreReviewMeta(records: ShopRankRecord[], items: ReviewItem[]): StoreReviewMeta {
  const rankDist = distFromRankRecords(records)
  const rankTotal = rankDist.reduce((sum, item) => sum + item.count, 0)
  const usesItems = rankTotal === 0
  const dist = usesItems ? distFromItems(items) : rankDist
  const total = usesItems ? items.length : rankTotal
  const weighted = dist.reduce((sum, item) => sum + item.star * item.count, 0)
  const bad = usesItems
    ? items.filter((item) => item.rating <= 2).length
    : dist.filter((item) => item.star <= 2).reduce((sum, item) => sum + item.count, 0)
  const replied = items.filter((item) => Boolean(item.reply)).length
  return {
    summary: {
      score: total > 0 ? Math.round((weighted / total) * 100) / 100 : 0,
      total,
      bad,
      replied,
      replyRate: total > 0 ? Math.round((replied / total) * 100) : 0,
    },
    dist,
    reasons: [],
  }
}
