import type { TrendPoint, TrendSeries } from '../../../shared/domain'
import { MerchantApi } from '../merchant/api'
import type { Collector, CollectorContext, RawCapture } from './types'
import { fetchFlowTrend } from './merchant-metrics'
import { fetchMerchantShops } from './reviews'

function isoDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 补齐缺失日期（接口只返回有数据的点），周末单独标出来给图表画底纹 */
export function buildTrend(points: TrendPoint[], days: number, endDate: Date): TrendSeries {
  const byDate = new Map(points.map((point) => [point.date, point.value]))
  const filled: TrendPoint[] = []
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(endDate)
    date.setDate(date.getDate() - offset)
    const key = isoDate(date)
    filled.push({ date: key, value: byDate.get(key) ?? 0 })
  }
  const weekendDates = filled
    .filter((point) => {
      const weekday = new Date(`${point.date}T00:00:00`).getDay()
      return weekday === 0 || weekday === 6
    })
    .map((point) => point.date)
  return { points: filled, weekendDates }
}

/**
 * 趋势采集器：曝光人数日趋势（客流分析 flowDataTendencyPC）。
 * 指数口径与总览「曝光人数」一致，避免两处数字打架。
 */
export const trendCollector: Collector = {
  module: 'trend',
  pagePath: '/gateway/mda/defaultData?componentId=flowDataTendencyPC',
  description: '曝光人数日趋势（近 14 / 30 天，真实接口）',
  implemented: true,
  async collect({ page, now }: CollectorContext) {
    const api = new MerchantApi(page, 'trend')
    const shops = await fetchMerchantShops(api)
    if (shops.length === 0) {
      throw new Error('shopinfo 没有返回门店（登录态可能已失效），本次不同步趋势')
    }
    const shopIds = shops.map((shop) => shop.id)

    const series: Array<{ key: 'trend:14' | 'trend:30'; value: TrendSeries }> = []
    for (const days of [14, 30] as const) {
      const end = new Date(now)
      const start = new Date(now)
      start.setDate(start.getDate() - (days - 1))
      const points = await fetchFlowTrend(api, shopIds, isoDate(start), isoDate(end))
      series.push({ key: `trend:${days}`, value: buildTrend(points, days, end) })
      await page.waitForTimeout(300)
    }

    const last14 = series[0].value.points
    const warnings: string[] = []
    if (last14.every((point) => point.value === 0)) {
      warnings.push('该账号近 14 天曝光人数为 0（经营宝后台本身如此）')
    }

    return {
      snapshots: series,
      raw: api.takeRaw() as RawCapture[],
      warnings,
    }
  },
}
