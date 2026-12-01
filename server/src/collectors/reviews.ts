import type { ReviewItem } from '../../../shared/domain'
import { MerchantApi } from '../merchant/api'
import type { Collector, CollectorContext, RawCapture } from './types'
import type { ReviewsMetaSnapshot } from '../snapshots'

interface CityShopResponse {
  data?: {
    currentShopIdStr?: string
    cityShops?: Array<{
      shopDTOList?: Array<{ shopIdStr?: string; shopName?: string; mtShopId?: number }>
    }>
  }
}

interface ReviewOverviewResponse {
  data?: { star?: number | null; totalReviewCount?: number | null }
}

interface ReviewRecentStatsResponse {
  data?: { newBadReviewCount?: number; badReviewReplyPercent?: string }
}

interface ReviewDetail {
  reviewId?: number | string
  id?: number | string
  starScore?: number
  score?: number
  reviewContent?: string
  content?: string
  reviewTime?: string | number
  createTime?: string | number
  dealGroupName?: string
  serviceName?: string
  userName?: string
  orderId?: string | number
  replyContent?: string
}

interface ReviewListResponse {
  data?: { totalSize?: number; reviewDetails?: ReviewDetail[] }
}

interface ShopRankRecord {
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

interface ShopRankResponse {
  msg?: { records?: ShopRankRecord[] }
}

function maskName(name?: string): string | undefined {
  if (!name) return undefined
  return name.length <= 1 ? name : `${name.slice(0, 1)}**`
}

function formatTime(value?: string | number): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const mi = String(date.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

function toReviewItem(detail: ReviewDetail, store: string): ReviewItem {
  const rating = Number(detail.starScore ?? detail.score ?? 0)
  return {
    id: String(detail.reviewId ?? detail.id ?? Math.random().toString(16).slice(2)),
    rating,
    store,
    project: String(detail.dealGroupName ?? detail.serviceName ?? ''),
    time: formatTime(detail.reviewTime ?? detail.createTime),
    body: String(detail.reviewContent ?? detail.content ?? ''),
    patient: maskName(detail.userName),
    orderNo: detail.orderId ? String(detail.orderId) : undefined,
    reply: detail.replyContent
      ? { who: '商家回复', text: String(detail.replyContent) }
      : undefined,
  }
}

/**
 * 评价采集器：纯 API（同源 fetch + Cookie），不读 DOM。
 * 接口：
 *  - GET  /merchant/portal/common/cityshop
 *  - POST /gateway/merchant/review/overview     { platform:1, shopIds:[id] }
 *  - POST /gateway/merchant/review/recentStats  { platform:1, dateScope:2, shopIds:[id] }
 *  - POST /gateway/merchant/review/list         { platform:1, shopIds:[id], startTime, endTime, aiReply:false, pageNo, pageSize }
 *  - GET  /comment/shoprank/shopranklist         ?beginDate&endDate&pageNo&pageSize&cityId
 */
export const reviewsCollector: Collector = {
  module: 'reviews',
  pagePath: '/vg-platform-reviewmanage/rating-management/index.html',
  description: '评价：总评分/新增评价/差评回复率/评价列表/星级分布（纯 API）',
  implemented: true,
  async collect({ page, now }: CollectorContext) {
    const api = new MerchantApi(page, 'reviews')
    const city = await api.call<CityShopResponse>('/merchant/portal/common/cityshop?pageSource=portalFrameV2')
    const shops = city.data?.cityShops?.flatMap((item) => item.shopDTOList ?? []) ?? []
    const current =
      shops.find((item) => item.shopIdStr === city.data?.currentShopIdStr) ?? shops[0]
    const shopId = Number(current?.shopIdStr ?? 0)
    const storeName = String(current?.shopName ?? '当前门店')

    const end = now.getTime()
    const start = end - 30 * 24 * 3600 * 1000
    const beginDate = new Date(start).toISOString().slice(0, 10)
    const endDate = new Date(end).toISOString().slice(0, 10)

    const [overview, recent, list, rank] = await Promise.all([
      api.call<ReviewOverviewResponse>('/gateway/merchant/review/overview', {
        method: 'POST',
        body: { platform: 1, shopIds: [shopId] },
      }),
      api.call<ReviewRecentStatsResponse>('/gateway/merchant/review/recentStats', {
        method: 'POST',
        body: { platform: 1, dateScope: 2, shopIds: [shopId] },
      }),
      api.call<ReviewListResponse>('/gateway/merchant/review/list', {
        method: 'POST',
        body: {
          platform: 1,
          shopIds: [shopId],
          startTime: start,
          endTime: end,
          aiReply: false,
          pageNo: 1,
          pageSize: 20,
        },
      }),
      api.call<ShopRankResponse>(
        `/comment/shoprank/shopranklist?beginDate=${beginDate}&endDate=${endDate}&pageNo=1&pageSize=20&cityId=0`,
      ),
    ])

    const details = list.data?.reviewDetails ?? []
    const items = details.map((detail) => toReviewItem(detail, storeName))
    const pending = items.filter((item) => !item.reply)
    const replied = items.filter((item) => !!item.reply)

    const total = Number(overview.data?.totalReviewCount ?? items.length)
    const bad = Number(recent.data?.newBadReviewCount ?? 0)
    const replyRate = Number.parseFloat(String(recent.data?.badReviewReplyPercent ?? '0').replace('%', '')) || 0
    const score = Number(overview.data?.star ?? 0)

    const rankRecord =
      rank.msg?.records?.find(
        (record) => String(record.shopIdStr) === String(shopId) || record.shopName === storeName,
      ) ?? rank.msg?.records?.[0]

    const dist = [
      { star: 5, count: Number(rankRecord?.score5 ?? 0) + Number(rankRecord?.score4Point5 ?? 0) },
      { star: 4, count: Number(rankRecord?.score4 ?? 0) + Number(rankRecord?.score3Point5 ?? 0) },
      { star: 3, count: Number(rankRecord?.score3 ?? 0) + Number(rankRecord?.score2Point5 ?? 0) },
      { star: 2, count: Number(rankRecord?.score2 ?? 0) + Number(rankRecord?.score1Point5 ?? 0) },
      { star: 1, count: Number(rankRecord?.score1 ?? 0) + Number(rankRecord?.score0Point5 ?? 0) },
    ]

    const meta: ReviewsMetaSnapshot = {
      summary: {
        score,
        total,
        bad,
        replied: Math.max(0, total - pending.length),
        replyRate,
      },
      dist,
      reasons: [],
    }

    const warnings: string[] = []
    if (!rankRecord) warnings.push('评价排行里没有当前门店，星级分布为 0')
    if (total === 0) warnings.push('当前门店近 30 天没有评价数据（接口返回 0）')

    return {
      snapshots: [
        { key: 'reviews:pending', value: pending },
        { key: 'reviews:replied', value: replied },
        { key: 'reviews:meta', value: meta },
      ],
      raw: api.takeRaw() as RawCapture[],
      warnings,
    }
  },
}
