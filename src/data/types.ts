/** 领域模型：与后端接口字段保持一致，后端就绪后可直接复用。 */

export type RangeKey = 'today' | '7d' | '30d'

export interface KpiItem {
  label: string
  value: string
  unit?: string
  delta?: string
  tone?: 'up' | 'down'
  showArrow?: boolean
  note?: string
}

export interface StoreRow {
  id: string
  name: string
  district: string
  storeNo: string
  /** 门店评分（美团展示口径） */
  rating: number
  /** 近 7 天核销额，单位元 */
  revenue: number
  exposure: number
  /** 点击率，百分比数值 */
  ctr: number
  visits: number
  /** 环比，百分比数值，可为负 */
  mom: number
  authExpiresAt: string
  authExpiringSoon: boolean
  accepting: boolean
}

export type CellLevel = '0' | '1' | '2' | '3' | 'full'

export interface CapacityRow {
  store: string
  /** [已约, 可约]，与 SLOT_LABELS 一一对应 */
  slots: Array<[number, number]>
}

export interface PendingAppointment {
  id: string
  time: string
  store: string
  project: string
  source: string
  patient: string
}

export type DayOffset = -1 | 0 | 1

export interface ReviewItem {
  id: string
  rating: number
  store: string
  project: string
  time: string
  body: string
  patient?: string
  orderNo?: string
  reason?: string
  reply?: { who: string; text: string }
}

export interface ReplyTemplate {
  id: string
  label: string
  text: string
}

export interface ProductItem {
  id: string
  name: string
  meta: string
  price: number
  sold: number
  /** 库存份数，null 表示不限 */
  stock: number | null
  coverage: number
  status: 'on' | 'low'
}

/** 价格矩阵：stores 与 PRICE_STORES 顺序一致，null 表示未上架 */
export interface PriceRow {
  id: string
  name: string
  meta: string
  basePrice: number
  stores: Array<number | null>
}
