/**
 * 前后端共用的领域模型。
 * 前端 `src/data/types.ts` 直接 re-export；后端 `server/` 也 import 这里，
 * 保证 API 字段和页面类型永远一致。
 */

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
  /** 已核销券数（门店维度；仅近 7 天真实采集，mock 三个范围都有） */
  redeemedCount?: number
  /** 待使用券数 */
  pendingCount?: number
  /** 已退款券数 */
  refundedCount?: number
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
  /** 门店 id：按店筛选的稳定关联；旧快照没有时回退用 store 名称 */
  storeId?: string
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

/* ------------------------------------------------------------------ *
 * HTTP 契约（server/src/api 与前端 src/data/api.ts 共用）
 * ------------------------------------------------------------------ */

export interface TrendPoint {
  /** YYYY-MM-DD */
  date: string
  value: number
}

export interface TrendSeries {
  points: TrendPoint[]
  /** 周末日期（画底纹用），与 points.date 同格式 */
  weekendDates: string[]
}

/** 按门店筛选时的口径说明（不带 storeId 的响应没有这个字段） */
export interface StoreScopeInfo {
  storeId: string
  storeName: string
  /** 当前时间范围是否有门店维度指标 */
  metrics: boolean
  /** 当前时间范围是否有门店维度趋势 */
  trend: boolean
}

export interface OverviewResponse {
  range: RangeKey
  /** 副标题上的一句话口径说明 */
  sub: string
  kpis: KpiItem[]
  stores: StoreRow[]
  trend: TrendSeries
  updatedAt: string
  /** 有模块未接入/未同步时为 true，前端展示“部分数据未接入” */
  partial: boolean
  /** 仅按门店筛选时存在 */
  scope?: StoreScopeInfo
}

export interface StoreSettings {
  /** 统一营业时间 */
  businessHours: string
  /** 打烊前多少分钟停止接单 */
  cutOffMinutes: number
  alertBadReview: boolean
  followBasePrice: boolean
}

export interface SyncLogEntry {
  at: string
  text: string
  ok: boolean
}

export interface StoresResponse {
  items: StoreRow[]
  settings: StoreSettings
  syncLog: SyncLogEntry[]
  priceDiffs: number
  updatedAt: string
}

export interface ScheduleStats {
  used: number
  total: number
  pending: number
  fullSlots: number
  arrivalRate: number
}

export interface ScheduleResponse {
  day: DayOffset
  label: string
  weekday: string
  capacity: CapacityRow[]
  pending: PendingAppointment[]
  pendingTotal: number
  cancelReasons: Array<{ label: string; value: number }>
  stats: ScheduleStats
  updatedAt: string
}

export interface ReviewSummary {
  score: number
  total: number
  bad: number
  replied: number
  replyRate: number
}

export interface ReviewsResponse {
  items: ReviewItem[]
  summary: ReviewSummary
  dist: Array<{ star: number; count: number }>
  reasons: Array<{ label: string; value: number }>
  updatedAt: string
}

export interface ProductsResponse {
  items: ProductItem[]
  updatedAt: string
}

export interface PricesResponse {
  stores: string[]
  storeNos: string[]
  rows: PriceRow[]
  diffs: number
  maxGap: number
  updatedAt: string
}

/* ---------------- 登录 / 会话 ---------------- */

export type DataSource = 'mock' | 'merchant-web'

export type SessionStatus = 'active' | 'expired' | 'none'

export interface AccountInfo {
  name: string
  storeCount: number
}

export interface SessionInfo {
  loggedIn: boolean
  status: SessionStatus
  account?: AccountInfo
  lastLoginAt?: string
  lastKeepAliveAt?: string
  /** 过期提示（仅展示，不保证准确） */
  expiresHint?: string
  checkedAt: string
}

export interface MetaInfo {
  dataSource: DataSource
  adapterVersion: string
  session: SessionInfo
  needsReauth: boolean
  lastSync: Record<string, string>
  /** 最近一次同步的模块结果（采集健康度） */
  lastSyncRun?: {
    id: string
    status: 'running' | 'done' | 'failed'
    finishedAt?: string
    modules: SyncModuleResult[]
  }
  storeCount: number
  warnings: string[]
  generatedAt: string
}

export interface QrChallenge {
  challengeId: string
  /** data URL（image/png 或 image/svg+xml）；窗口登录模式为空 */
  image: string
  expiresAt: string
  hint?: string
  /** 二维码来源域名，例如 open.weixin.qq.com / browser-window */
  source?: string
}

export type QrStatus = 'pending' | 'scanned' | 'confirmed' | 'expired' | 'failed'

export interface QrStatusResponse {
  status: QrStatus
  account?: AccountInfo
  message?: string
  /** 运营宝登录页给用户的额外提示（例如「请用微信扫一扫」） */
  hint?: string
}

export type ChallengeType = 'captcha' | 'sms' | 'slider'

export interface LoginChallenge {
  status: 'challenge'
  challengeId: string
  type: ChallengeType
  /** 图形验证码图片（data URL） */
  image?: string
  hint?: string
}

export interface LoginSuccess {
  status: 'ok'
  account: AccountInfo
}

export type PasswordLoginResult = LoginSuccess | LoginChallenge

export type ChallengeSubmitResult = LoginSuccess | LoginChallenge

export interface SyncModuleResult {
  module: string
  status: 'done' | 'failed' | 'skipped'
  rawCount: number
  error?: string
  /** 非致命提醒，例如「接口结构可能改版」 */
  warnings?: string[]
}

export interface SyncRunResponse {
  runId: string
  status: 'running' | 'done' | 'failed'
  startedAt: string
  finishedAt?: string
  modules: SyncModuleResult[]
}

/* ------------------------------------------------------------------ *
 * 写模式（模拟可撤销 / 真实不可撤销）
 * ------------------------------------------------------------------ */

export type WriteModule = 'reviews' | 'stores' | 'products' | 'prices'

/**
 * - `local`：只存在本机的配置（营业设置/提醒/模板/草稿），不审计、不涉及撤销；
 * - `upstream`：会改到门店业务数据的操作（回复/接单/商品/价格），落审计。
 */
export type WriteKind = 'local' | 'upstream'

export type WriteOpId =
  | 'review.reply'
  | 'review.batch-reply'
  | 'store.accepting'
  | 'product.create'
  | 'product.update'
  | 'price.update'
  | 'price.align'
  /** 撤销本身也留一条审计，但不可再撤销 */
  | 'system.undo'

export interface WriteCapability {
  id: WriteOpId
  module: WriteModule
  label: string
  description: string
  kind: WriteKind
  risk: 'low' | 'medium' | 'high'
  enabled: boolean
  disabledReason?: string
  /** 当前数据源下执行后能否撤销 */
  reversible: boolean
}

export interface WriteCapabilitiesResponse {
  dataSource: DataSource
  /** 已录制的真实写接口数 */
  recordedUpstream: number
  totalUpstream: number
  items: WriteCapability[]
}

export type MutationStatus = 'applied' | 'failed' | 'undone'

export interface MutationRecord {
  id: string
  at: string
  op: WriteOpId
  module: string
  label: string
  target?: string
  summary: string
  dataSource: DataSource
  kind: WriteKind
  status: MutationStatus
  reversible: boolean
  undoable: boolean
  /** 「之后又有修改」「当前数据已变化」 */
  undoBlockedReason?: string
  undoOf?: string
  error?: string
}

export interface MutationsResponse {
  items: MutationRecord[]
  undoableCount: number
}

/** 写接口统一响应：单条操作 records.length === 1；mock 批量回复原子化也是 1 条 */
export interface WriteResponse {
  records: MutationRecord[]
  result?: unknown
}

export interface UndoResponse {
  record: MutationRecord
  original: MutationRecord
}

export interface ReviewNoticeSettings {
  enabled: boolean
  newReview: boolean
  badReview: boolean
  dailyDigest: boolean
}

export interface ReviewDraft {
  reviewId: string
  text: string
  updatedAt: string
}

export interface SettingsResponse {
  stores: StoreSettings
  reviews: {
    notice: ReviewNoticeSettings
    templates: ReplyTemplate[]
    drafts: ReviewDraft[]
  }
}
