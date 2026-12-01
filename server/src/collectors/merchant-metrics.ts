import type { TrendPoint } from '../../../shared/domain'
import { MerchantApi } from '../merchant/api'

/** 经营参谋/客流/核销的通用请求参数（表单） */
interface MetricsBase {
  source: string
  device: string
  platform: string
  date: string
  shopIds: string
}

function base(shopIds: string[], from: string, to: string): MetricsBase {
  return {
    source: '1',
    device: 'pc',
    platform: '0',
    date: `${from},${to}`,
    shopIds: shopIds.join(','),
  }
}

/** "1.1万" / "1,412次" / "411人" / "3.80%" → 数字（万/亿按中文单位换算） */
export function parseCnNumber(input: unknown): number {
  if (typeof input === 'number') return input
  const text = String(input ?? '').replace(/[,\s人次张个元￥¥]/g, '')
  if (!text) return 0
  const match = text.match(/^(-?\d+(?:\.\d+)?)(万|亿|w|W)?%?$/)
  if (!match) {
    const plain = Number.parseFloat(text.replace(/[^\d.-]/g, ''))
    return Number.isFinite(plain) ? plain : 0
  }
  const value = Number.parseFloat(match[1])
  if (match[2] === '万' || match[2] === 'w' || match[2] === 'W') return Math.round(value * 10_000)
  if (match[2] === '亿') return Math.round(value * 100_000_000)
  return value
}

export interface FlowSummary {
  exposure: number
  exposureTimes: number
  visits: number
  visitTimes: number
  exposureToVisitRate: number
  intentUsers: number
  orders: number
  leads: number
  /** 环比文案，例如 "较上7天 +135%" */
  exposureDelta?: string
  exposureTone?: 'up' | 'down'
}

interface FlowComponent {
  componentId?: string
  body?: { data?: Array<{ name?: string; typeId?: number; value?: string; suffix?: string; sub?: Array<{ name?: string; value?: string; flag?: string }> }> }
}

/** 客流分析：曝光人数/访问人数/转化率（近 N 天，按门店集合聚合） */
export async function fetchFlowSummary(
  api: MerchantApi,
  shopIds: string[],
  from: string,
  to: string,
): Promise<FlowSummary> {
  const json = await api.call<{ data?: FlowComponent[] }>('/gateway/mda/defaultData', {
    form: { ...base(shopIds, from, to), pageType: 'flowAnalysis', typeIds: '1' },
  })
  const summary = (json.data ?? []).find((item) => item.componentId === 'flowDataSummaryPC')
  const metrics = summary?.body?.data ?? []
  const pick = (typeId: number) => metrics.find((item) => item.typeId === typeId)

  const exposure = pick(1)
  const exposureDelta = exposure?.sub?.[0]
  return {
    exposure: parseCnNumber(exposure?.value ?? 0),
    exposureTimes: parseCnNumber(pick(13)?.value ?? 0),
    visits: parseCnNumber(pick(2)?.value ?? 0),
    visitTimes: parseCnNumber(pick(14)?.value ?? 0),
    exposureToVisitRate: parseCnNumber(pick(3)?.value ?? 0),
    intentUsers: parseCnNumber(pick(4)?.value ?? 0),
    orders: parseCnNumber(pick(6)?.value ?? 0),
    leads: parseCnNumber(pick(12)?.value ?? 0),
    exposureDelta: exposureDelta ? `${exposureDelta.name ?? ''} ${exposureDelta.value ?? ''}`.trim() : undefined,
    exposureTone: exposureDelta?.flag === '2' ? 'down' : 'up',
  }
}

/** 曝光人数日趋势（客流分析的走势组件） */
export async function fetchFlowTrend(
  api: MerchantApi,
  shopIds: string[],
  from: string,
  to: string,
): Promise<TrendPoint[]> {
  const json = await api.call<{
    data?: Array<{
      componentId?: string
      body?: { data?: Array<{ xAxis?: string[]; series?: Array<{ name?: string; data?: number[] }> }> }
    }>
  }>('/gateway/mda/defaultData?componentId=flowDataTendencyPC', {
    form: { ...base(shopIds, from, to), pageType: 'flowAnalysis', typeIds: '1' },
  })
  const chart = (json.data ?? []).find((item) => item.componentId === 'flowDataTendencyPC')?.body?.data?.[0]
  const xAxis = chart?.xAxis ?? []
  const series = chart?.series?.find((item) => (item.name ?? '').includes('曝光')) ?? chart?.series?.[0]
  const values = series?.data ?? []
  const year = Number(to.slice(0, 4))
  return xAxis
    .map((label, index) => {
      const [month, day] = label.split('/').map((part) => Number(part))
      if (!month || !day) return null
      // 跨年时（12 月看 1 月）月份会变小，按 to 的年份推断
      const yearOfPoint = month > Number(to.slice(5, 7)) ? year - 1 : year
      const date = `${yearOfPoint}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      return { date, value: Number(values[index] ?? 0) }
    })
    .filter((item): item is TrendPoint => item !== null)
}

export interface RedeemSummary {
  redeemedAmount: number
  redeemedCount: number
  pendingAmount: number
  pendingCount: number
  refundedAmount: number
  refundedCount: number
}

/** 核销及退款分析：已核销 / 待使用 / 已退款（券数与售价金额） */
export async function fetchRedeemSummary(
  api: MerchantApi,
  shopIds: string[],
  from: string,
  to: string,
): Promise<RedeemSummary> {
  const json = await api.call<{
    data?: Array<{
      componentId?: string
      body?: { tr?: Array<Record<string, unknown>> }
    }>
  }>('/gateway/adviser/data', {
    form: { ...base(shopIds, from, to), pageType: 'shopRedeemedInfo', sign: '' },
  })
  const table = (json.data ?? []).find((item) => item.componentId === 'shopRedeemedTable')
  const rows = table?.body?.tr ?? []
  const rowOf = (name: string) => rows.find((row) => String(row.redeemeName ?? '') === name)
  const num = (row: Record<string, unknown> | undefined, key: string) =>
    row ? parseCnNumber(row[key] ?? 0) : 0

  return {
    redeemedAmount: num(rowOf('已核销'), 'amt_sum'),
    redeemedCount: num(rowOf('已核销'), 'cnt_sum'),
    pendingAmount: num(rowOf('待使用'), 'amt_sum'),
    pendingCount: num(rowOf('待使用'), 'cnt_sum'),
    refundedAmount: num(rowOf('已退款'), 'amt_sum'),
    refundedCount: num(rowOf('已退款'), 'cnt_sum'),
  }
}
