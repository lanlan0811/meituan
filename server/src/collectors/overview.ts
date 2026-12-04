import type { KpiItem, StoreRow } from '../../../shared/domain'
import { MerchantApi } from '../merchant/api'
import type { OverviewSnapshot } from '../snapshots'
import type { Collector, CollectorContext, RawCapture } from './types'
import { fetchFlowSummary, fetchRedeemSummary } from './merchant-metrics'
import { fetchMerchantShops } from './reviews'

const yuan = (value: number) => `¥${Math.round(value).toLocaleString('zh-CN')}`

const CN = (value: number) =>
  value >= 10_000 ? `${(value / 10_000).toFixed(1)}万` : value.toLocaleString('zh-CN')

interface ShopScoreResponse {
  data?: { dataList?: Array<{ dpShopId?: number | string; shopScore?: string }> }
}

interface RangeSpec {
  key: 'today' | '7d' | '30d'
  label: string
  days: number
}

const RANGES: RangeSpec[] = [
  { key: 'today', label: '今日', days: 0 },
  { key: '7d', label: '近 7 天', days: 6 },
  { key: '30d', label: '近 30 天', days: 29 },
]

function isoDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/**
 * 运营总览采集器（纯 API）：
 *  - 客流分析 /gateway/mda/defaultData  → 曝光人数 / 访问人数 / 转化率
 *  - 核销及退款 /gateway/adviser/data   → 已核销券数、售价金额、退款
 *  - 门店评分  /gateway/merchant/review/shop/dataList
 *
 * 三个时间范围各取一次账号级汇总；门店维度只取近 7 天（避免每店×每范围的请求爆炸）。
 */
export const overviewCollector: Collector = {
  module: 'overview',
  pagePath: '/gateway/mda/defaultData（客流分析）+ /gateway/adviser/data（核销分析）',
  description: '运营总览：核销额/核销券数/曝光人数/访问人数（真实接口）',
  implemented: true,
  async collect({ page, now }: CollectorContext) {
    const api = new MerchantApi(page, 'overview')
    const shops = await fetchMerchantShops(api)
    if (shops.length === 0) {
      throw new Error('shopinfo 没有返回门店（登录态可能已失效），本次不同步总览')
    }
    const shopIds = shops.map((shop) => shop.id)
    const today = new Date(now)

    // 门店评分（一次拿全部门店）
    const scores = await api
      .call<ShopScoreResponse>('/gateway/merchant/review/shop/dataList', {
        method: 'POST',
        body: { platform: 1, dateType: 2, sort: 'desc', sortType: 1, shopIds, pageNo: 1, pageSize: 20 },
      })
      .catch(() => null)
    const scoreById = new Map(
      (scores?.data?.dataList ?? []).map((item) => [
        String(item.dpShopId ?? ''),
        Number.parseFloat(String(item.shopScore ?? '0')) || 0,
      ]),
    )

    const snapshots: Array<{ key: `overview:${RangeSpec['key']}`; value: OverviewSnapshot }> = []
    const warnings: string[] = []

    for (const range of RANGES) {
      const end = today
      const start = new Date(today)
      start.setDate(start.getDate() - range.days)
      const from = isoDate(start)
      const to = isoDate(end)

      const flow = await fetchFlowSummary(api, shopIds, from, to)
      const redeem = await fetchRedeemSummary(api, shopIds, from, to)

      const kpis: KpiItem[] = [
        {
          label: '核销额',
          value: yuan(redeem.redeemedAmount),
          note: `${range.label} · 已核销 ${redeem.redeemedCount} 张`,
        },
        {
          label: '到店核销',
          value: String(redeem.redeemedCount),
          unit: '张',
          note: `待使用 ${redeem.pendingCount} 张 · 退款 ${redeem.refundedCount} 张`,
        },
        {
          label: '曝光人数',
          value: CN(flow.exposure),
          unit: '人',
          delta: flow.exposureDelta,
          tone: flow.exposureTone,
          showArrow: Boolean(flow.exposureDelta),
          note: flow.exposureDelta ? undefined : '客流分析',
        },
        {
          label: '访问人数',
          value: flow.visits.toLocaleString('zh-CN'),
          unit: '人',
          note: `曝光访问转化率 ${flow.exposureToVisitRate.toFixed(2)}%`,
        },
      ]

      // 门店维度：只在近 7 天取，逐店各一次请求
      let storeRows: StoreRow[] = []
      if (range.key === '7d') {
        for (const shop of shops) {
          const shotFlow = await fetchFlowSummary(api, [shop.id], from, to).catch(() => null)
          const shopRedeem = await fetchRedeemSummary(api, [shop.id], from, to).catch(() => null)
          await page.waitForTimeout(400)
          storeRows.push({
            id: shop.id,
            name: shop.name,
            district: (shop.address ?? '').slice(0, 18),
            storeNo: shop.mtShopId ?? shop.id,
            rating: scoreById.get(shop.id) ?? 0,
            revenue: shopRedeem?.redeemedAmount ?? 0,
            exposure: shotFlow?.exposure ?? 0,
            ctr: shotFlow?.exposureToVisitRate ?? 0,
            visits: shotFlow?.visits ?? 0,
            // 门店维度券数：核销分析接口已经按店返回，不用额外请求
            redeemedCount: shopRedeem?.redeemedCount ?? 0,
            pendingCount: shopRedeem?.pendingCount ?? 0,
            refundedCount: shopRedeem?.refundedCount ?? 0,
            mom: 0,
            authExpiresAt: '',
            authExpiringSoon: false,
            accepting: true,
          })
        }
        storeRows.sort((a, b) => b.revenue - a.revenue || b.exposure - a.exposure)
        if (storeRows.every((row) => row.exposure === 0)) {
          warnings.push('该账号近 7 天曝光人数为 0（经营宝后台本身如此）')
        }
      }

      const sub = `${shops.length} 家门店 · ${range.label} · 数据来自美团经营宝（客流分析 + 核销分析）`
      snapshots.push({ key: `overview:${range.key}`, value: { sub, kpis, stores: storeRows } })
    }

    return {
      snapshots,
      raw: api.takeRaw() as RawCapture[],
      warnings,
    }
  },
}
