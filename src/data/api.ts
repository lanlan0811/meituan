/**
 * 后端接口封装。字段类型全部来自 `shared/domain.ts`，与 server 共用。
 */
import type {
  ChallengeSubmitResult,
  DayOffset,
  MetaInfo,
  OverviewResponse,
  PasswordLoginResult,
  PricesResponse,
  ProductsResponse,
  QrChallenge,
  QrStatusResponse,
  RangeKey,
  ReviewsResponse,
  ScheduleResponse,
  SessionInfo,
  StoresResponse,
  SyncRunResponse,
} from './types'
import { request } from './client'

export const api = {
  health: () => request<{ ok: boolean; version: string; dataSource: string }>('/api/health'),
  meta: () => request<MetaInfo>('/api/meta'),
  session: () => request<SessionInfo>('/api/auth/session'),

  startQr: () => request<QrChallenge>('/api/auth/qr', { method: 'POST', body: {}, timeoutMs: 60_000 }),
  /** 真实通道兜底：在可见浏览器窗口里手动登录 */
  openBrowserLogin: () =>
    request<QrChallenge>('/api/auth/browser/open', { method: 'POST', body: {}, timeoutMs: 60_000 }),
  pollQr: (id: string) => request<QrStatusResponse>(`/api/auth/qr/${id}`),
  /** 仅 mock 数据源可用：模拟扫码成功 */
  confirmQr: (id: string) => request<{ status: string }>(`/api/auth/qr/${id}/confirm`, { method: 'POST', body: {} }),
  passwordLogin: (account: string, password: string) =>
    request<PasswordLoginResult>('/api/auth/password', {
      method: 'POST',
      body: { account, password },
      timeoutMs: 60_000,
    }),
  submitChallenge: (id: string, code: string) =>
    request<ChallengeSubmitResult>(`/api/auth/challenge/${id}`, { method: 'POST', body: { code }, timeoutMs: 60_000 }),
  logout: () => request<void>('/api/auth/logout', { method: 'POST', body: {}, timeoutMs: 60_000 }),

  overview: (range: RangeKey) => request<OverviewResponse>(`/api/overview?range=${range}`),
  stores: () => request<StoresResponse>('/api/stores'),
  schedule: (day: DayOffset) => request<ScheduleResponse>(`/api/schedule?day=${day}`),
  reviews: (status: 'pending' | 'replied', store?: string) =>
    request<ReviewsResponse>(`/api/reviews?status=${status}${store ? `&store=${encodeURIComponent(store)}` : ''}`),
  products: () => request<ProductsResponse>('/api/products'),
  prices: () => request<PricesResponse>('/api/prices'),

  sync: () => request<SyncRunResponse>('/api/sync', { method: 'POST', body: {} }),
  syncRun: (id: string) => request<SyncRunResponse>(`/api/sync/${id}`),
}

export type Api = typeof api

/**
 * 触发一次同步并轮询到结束（后端是 202 + 轮询模式）。
 * 页面上的「立即同步」「同步全部」都走这里，保证行为一致。
 */
export async function runSyncFlow(timeoutMs = 60_000): Promise<SyncRunResponse> {
  const started = await api.sync()
  let current = started
  const deadline = Date.now() + timeoutMs
  while (current.status === 'running' && Date.now() < deadline) {
    await new Promise((resolve) => window.setTimeout(resolve, 500))
    current = await api.syncRun(current.runId)
  }
  return current
}
