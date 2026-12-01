import type { ReviewItem } from '../../../shared/domain'
import { MerchantApi } from '../merchant/api'
import type { Collector, CollectorContext, RawCapture } from './types'
import type { ReviewsMetaSnapshot } from '../snapshots'

export interface MerchantShop {
  id: string
  name: string
  address?: string
  mtShopId?: string
}

interface ShopInfoResponse {
  data?: {
    shopInfoList?: Array<{
      shopId?: string
      shopName?: string
      branchName?: string
      exts?: string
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
  shopInfo?: { shopId?: number | string; shopName?: string }
  userInfo?: { nickName?: string }
  reviewDetail?: {
    reviewInfo?: {
      shopId?: number | string
      reviewId?: number | string
      star?: string | number
      accurateStar?: number
      content?: string
      addTime?: number
    }
    replyList?: Array<{
      replyId?: number
      replyBody?: string
      addTime?: number
      userInfo?: { nickName?: string }
    }>
    orderInfo?: { dealGroupName?: string; dealName?: string } | null
  }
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

/** 把评价正文里的 [商户]/[医生]/[效果]/[服务] 分段标签去掉，保留可读文本 */
function cleanContent(content?: string): string {
  return String(content ?? '')
    .replace(/\[(商户|医生|效果|服务)\]/g, '')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
}

/** 从 shopinfo 拿账号下的全部门店（id + 名称 + 地址） */
export async function fetchMerchantShops(api: MerchantApi): Promise<MerchantShop[]> {
  const json = await api.call<ShopInfoResponse>('/gateway/merchant/general/shopinfo', {
    method: 'POST',
    body: { bizType: 'pc-shouye', device: 'pc', currentTab: 'city', shopIds: '0' },
  })
  const list = json.data?.shopInfoList ?? []
  return list
    .filter((item) => item.shopId && item.shopId !== '0')
    .map((item) => {
      const name = item.branchName ? `${item.shopName} · ${item.branchName}` : String(item.shopName ?? '')
      let address: string | undefined
      let mtShopId: string | undefined
      try {
        const exts = JSON.parse(item.exts ?? '{}') as { address?: string; mtShopId?: string }
        address = exts.address
        mtShopId = exts.mtShopId
      } catch {
        // exts 不是 JSON 就忽略
      }
      return { id: String(item.shopId), name, address, mtShopId }
    })
}

export const reviewsCollector: Collector = {
  module: 'reviews',
  pagePath: '/vg-platform-reviewmanage/rating-management/index.html',
  description: '评价：总评分/新增评价/差评回复率/评价列表/星级分布（纯 API，覆盖账号下全部门店）',
  implemented: true,
  async collect({ page, now }: CollectorContext) {
    const api = new MerchantApi(page, 'reviews')
    const shops = await fetchMerchantShops(api)
    if (shops.length === 0) {
      throw new Error('shopinfo 没有返回门店（登录态可能已失效），本次不同步评价')
    }
    const shopIds = shops.map((shop) => Number(shop.id)).filter((id) => Number.isFinite(id) && id > 0)
    const storeNames = new Map(shops.map((shop) => [String(shop.id), shop.name]))

    const end = now.getTime()
    const start = end - 90 * 24 * 3600 * 1000
    const beginDate = new Date(start).toISOString().slice(0, 10)
    const endDate = new Date(end).toISOString().slice(0, 10)

    const [overview, recent, rank] = await Promise.all([
      api.call<ReviewOverviewResponse>('/gateway/merchant/review/overview', {
        method: 'POST',
        body: { platform: 1, shopIds },
      }),
      api.call<ReviewRecentStatsResponse>('/gateway/merchant/review/recentStats', {
        method: 'POST',
        body: { platform: 1, dateScope: 2, shopIds },
      }),
      api.call<ShopRankResponse>(
        `/comment/shoprank/shopranklist?beginDate=${beginDate}&endDate=${endDate}&pageNo=1&pageSize=20&cityId=0`,
      ),
    ])

    // 评价列表分页拉全（接口 pageSize 上限 20）
    const details: ReviewDetail[] = []
    let expected = 0
    for (let pageNo = 1; pageNo <= 5; pageNo += 1) {
      const page = await api.call<ReviewListResponse>('/gateway/merchant/review/list', {
        method: 'POST',
        body: {
          platform: 1,
          shopIds,
          startTime: start,
          endTime: end,
          aiReply: false,
          pageNo,
          pageSize: 20,
        },
      })
      const pageDetails = page.data?.reviewDetails ?? []
      expected = Number(page.data?.totalSize ?? pageDetails.length)
      details.push(...pageDetails)
      if (details.length >= expected || pageDetails.length === 0) break
    }
    const items: ReviewItem[] = details.map((detail, index) => {
      const info = detail.reviewDetail?.reviewInfo
      const reply = detail.reviewDetail?.replyList?.[0]
      const shopId = String(detail.shopInfo?.shopId ?? info?.shopId ?? '')
      const star = Number(info?.star ?? 0) / 10 || Number(info?.accurateStar ?? 0) / 10 || 0
      return {
        id: String(info?.reviewId ?? `review-${index}`),
        rating: Math.round(star * 10) / 10,
        store: storeNames.get(shopId) ?? String(detail.shopInfo?.shopName ?? ''),
        project: String(detail.reviewDetail?.orderInfo?.dealGroupName ?? detail.reviewDetail?.orderInfo?.dealName ?? ''),
        time: formatTime(info?.addTime),
        body: cleanContent(info?.content),
        patient: maskName(detail.userInfo?.nickName),
        reply: reply
          ? {
              who: `${reply.userInfo?.nickName ?? '商家回复'} · ${formatTime(reply.addTime)}`,
              text: String(reply.replyBody ?? ''),
            }
          : undefined,
      }
    })

    const pending = items.filter((item) => !item.reply)
    const replied = items.filter((item) => !!item.reply)

    const records = rank.msg?.records ?? []
    const mine = records.filter((record) => shopNamesMatch(record, shops))
    const bucket = (key: keyof ShopRankRecord) =>
      mine.reduce((sum, record) => sum + Number(record[key] ?? 0), 0)

    const dist = [
      { star: 5, count: bucket('score5') + bucket('score4Point5') },
      { star: 4, count: bucket('score4') + bucket('score3Point5') },
      { star: 3, count: bucket('score3') + bucket('score2Point5') },
      { star: 2, count: bucket('score2') + bucket('score1Point5') },
      { star: 1, count: bucket('score1') + bucket('score0Point5') },
    ]

    const total = Number(overview.data?.totalReviewCount ?? items.length)
    const bad = Number(recent.data?.newBadReviewCount ?? 0)
    const replyRate =
      Number.parseFloat(String(recent.data?.badReviewReplyPercent ?? '0').replace('%', '')) || 0
    const weighted = dist.reduce((sum, item) => sum + item.star * item.count, 0)
    const counted = dist.reduce((sum, item) => sum + item.count, 0)
    const score = counted > 0 ? Math.round((weighted / counted) * 100) / 100 : Number(overview.data?.star ?? 0)

    const meta: ReviewsMetaSnapshot = {
      summary: {
        score,
        total,
        bad,
        replied: replied.length,
        replyRate,
      },
      dist,
      reasons: [],
    }

    const warnings: string[] = []
    if (items.length === 0) warnings.push('评价列表为空（近 90 天接口返回 0 条）')
    if (pending.length === 0 && items.length > 0) warnings.push('近 90 天评价都已回复')
    if (mine.length === 0) warnings.push('评价排行里没有当前账号的门店，星级分布为 0')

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

function shopNamesMatch(record: ShopRankRecord, shops: MerchantShop[]): boolean {
  return shops.some(
    (shop) =>
      String(record.shopIdStr) === shop.id ||
      record.shopName === shop.name ||
      (record.shopName ?? '') === shop.name.replace(' · ', '（') + '）',
  )
}
