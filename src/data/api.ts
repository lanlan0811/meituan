/**
 * 前后端分离的接口边界。
 *
 * 当前页面直接读 `data/mock.ts`（演示数据）。后端就绪后：
 * 1. 配置 VITE_API_BASE_URL；
 * 2. 把页面里的 `mock.xxx` 换成下面 `OpsApi` 的调用；
 * 3. 返回字段与 `data/types.ts` 一致，不需要改组件。
 */
import type { CapacityRow, DayOffset, KpiItem, RangeKey, ReviewItem, StoreRow } from './types'

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? ''

export interface OpsApi {
  /** GET /overview?range=7d */
  overview(range: RangeKey): Promise<{ kpis: KpiItem[]; stores: StoreRow[] }>
  /** GET /stores */
  stores(): Promise<StoreRow[]>
  /** POST /stores/:id/accepting  { accepting: boolean } */
  setAccepting(storeId: string, accepting: boolean): Promise<void>
  /** GET /schedule?day=-1|0|1 */
  capacity(day: DayOffset): Promise<CapacityRow[]>
  /** GET /reviews?status=pending|replied */
  reviews(status: 'pending' | 'replied'): Promise<ReviewItem[]>
  /** POST /reviews/:id/reply  { body: string } */
  replyReview(reviewId: string, body: string): Promise<void>
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    ...init,
  })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  return (await res.json()) as T
}

export function createHttpApi(): OpsApi {
  return {
    overview: (range) => request(`/overview?range=${range}`),
    stores: () => request('/stores'),
    setAccepting: (storeId, accepting) =>
      request(`/stores/${storeId}/accepting`, { method: 'POST', body: JSON.stringify({ accepting }) }),
    capacity: (day) => request(`/schedule?day=${day}`),
    reviews: (status) => request(`/reviews?status=${status}`),
    replyReview: (reviewId, body) =>
      request(`/reviews/${reviewId}/reply`, { method: 'POST', body: JSON.stringify({ body }) }),
  }
}
