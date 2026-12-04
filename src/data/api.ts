/** `GET /api/diagnostics`：交付后报障时一键拷走的自检信息（不含业务数据原文） */
export interface DiagnosticsInfo {
  version: string
  dataSource: string
  dataDir: string
  dbPath: string
  logDir: string
  logFile: string | null
  process: { pid: number; node: string; platform: string; uptimeSec: number }
  session: { status: string; loggedIn: boolean; account: string | null }
  storeCount: number
  snapshotKeys: string[]
  mutations: { total: number; applied: number; undone: number; failed: number }
  capabilities: { recordedUpstream: number; totalUpstream: number; enabled: string[] }
  lastSyncRun: { id: string; status: string; finishedAt: string | null } | null
  generatedAt: string
}
/**
 * 后端接口封装。字段类型全部来自 `shared/domain.ts`，与 server 共用。
 */
import type {
  ChallengeSubmitResult,
  DayOffset,
  MetaInfo,
  MutationsResponse,
  OverviewResponse,
  PasswordLoginResult,
  PricesResponse,
  ProductsResponse,
  QrChallenge,
  QrStatusResponse,
  RangeKey,
  ReplyTemplate,
  ReviewNoticeSettings,
  ReviewsResponse,
  ScheduleResponse,
  SessionInfo,
  SettingsResponse,
  StoresResponse,
  SyncRunResponse,
  UndoResponse,
  WriteCapabilitiesResponse,
  WriteResponse,
} from './types'
import { request, requestText } from './client'

export interface StoreSettingsPatch {
  businessHours?: string
  cutOffMinutes?: number
  alertBadReview?: boolean
  followBasePrice?: boolean
}

export const api = {
  health: () => request<{ ok: boolean; version: string; dataSource: string }>('/api/health'),
  meta: () => request<MetaInfo>('/api/meta'),
  diagnostics: () => request<DiagnosticsInfo>('/api/diagnostics'),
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

  overview: (range: RangeKey, storeId?: string) =>
    request<OverviewResponse>(
      `/api/overview?range=${range}${storeId ? `&storeId=${encodeURIComponent(storeId)}` : ''}`,
    ),
  stores: () => request<StoresResponse>('/api/stores'),
  schedule: (day: DayOffset) => request<ScheduleResponse>(`/api/schedule?day=${day}`),
  reviews: (status: 'pending' | 'replied', storeId?: string) =>
    request<ReviewsResponse>(
      `/api/reviews?status=${status}${storeId ? `&storeId=${encodeURIComponent(storeId)}` : ''}`,
    ),
  products: () => request<ProductsResponse>('/api/products'),
  prices: () => request<PricesResponse>('/api/prices'),

  sync: () => request<SyncRunResponse>('/api/sync', { method: 'POST', body: {} }),
  syncRun: (id: string) => request<SyncRunResponse>(`/api/sync/${id}`),

  /* ---------------- 写模式 ---------------- */

  writeCapabilities: () => request<WriteCapabilitiesResponse>('/api/writes/capabilities'),
  writes: (query: { limit?: number; module?: string; status?: string } = {}) => {
    const search = new URLSearchParams()
    if (query.limit) search.set('limit', String(query.limit))
    if (query.module) search.set('module', query.module)
    if (query.status) search.set('status', query.status)
    const suffix = search.toString()
    return request<MutationsResponse>(`/api/writes${suffix ? `?${suffix}` : ''}`)
  },
  writeOp: (op: string, body: unknown) =>
    request<WriteResponse>(`/api/writes/${encodeURIComponent(op)}`, { method: 'POST', body, timeoutMs: 45_000 }),
  undoWrite: (id: string) =>
    request<UndoResponse>(`/api/writes/${encodeURIComponent(id)}/undo`, { method: 'POST', body: {} }),

  /* ---------------- 本地设置 ---------------- */

  settings: () => request<SettingsResponse>('/api/settings'),
  putSettingsStores: (patch: StoreSettingsPatch) =>
    request<SettingsResponse>('/api/settings/stores', { method: 'PUT', body: patch }),
  putSettingsNotice: (patch: Partial<ReviewNoticeSettings>) =>
    request<SettingsResponse>('/api/settings/reviews/notice', { method: 'PUT', body: patch }),
  putSettingsTemplates: (items: ReplyTemplate[]) =>
    request<SettingsResponse>('/api/settings/reviews/templates', { method: 'PUT', body: { items } }),
  putDraft: (reviewId: string, text: string) =>
    request<SettingsResponse>(`/api/settings/reviews/drafts/${encodeURIComponent(reviewId)}`, {
      method: 'PUT',
      body: { text },
    }),
  deleteDraft: (reviewId: string) =>
    request<SettingsResponse>(`/api/settings/reviews/drafts/${encodeURIComponent(reviewId)}`, {
      method: 'DELETE',
    }),

  /* ---------------- 报表导出 ---------------- */

  overviewCsv: (range: RangeKey, storeId?: string) =>
    requestText(
      `/api/reports/overview.csv?range=${range}${storeId ? `&storeId=${encodeURIComponent(storeId)}` : ''}`,
    ),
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
