import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { DayOffset, QrStatusResponse, SessionInfo, SyncModuleResult } from '../../shared/domain'
import { countPriceDiffs, maxPriceGap } from '../../shared/seed'
import { ApiError } from './api-error'
import type { ServerConfig } from './config'
import type { Db } from './db'
import type { AuthProvider } from './auth/provider'
import type { SessionStore } from './auth/session'
import type { Snapshots } from './snapshots'
import type { SyncModule, SyncService } from './sync'
import { summarizeSyncWarnings } from './sync-summary'

export interface ApiDeps {
  config: ServerConfig
  db: Db
  snapshots: Snapshots
  session: SessionStore
  provider: AuthProvider
  sync: SyncService
}

const rangeSchema = z.enum(['today', '7d', '30d'])
const daySchema = z.union([z.literal('-1'), z.literal('0'), z.literal('1')])
const statusSchema = z.enum(['pending', 'replied'])

function parse<T>(schema: z.ZodType<T>, value: unknown, field: string): T {
  const result = schema.safeParse(value)
  if (!result.success) {
    throw new ApiError('BAD_REQUEST', `参数 ${field} 不合法`)
  }
  return result.data
}

function latest(...dates: Array<string | undefined>): string {
  return dates.filter(Boolean).sort().at(-1) ?? new Date().toISOString()
}

export function registerRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const { config, snapshots, session, provider, sync } = deps

  const requireAuth = (): SessionInfo => {
    const info = session.info()
    // expired 仍允许只读：页面继续显示最后一次快照，顶部横幅提示重新登录；
    // 同步等写操作会走 session.isActive() 检查并返回 NEEDS_REAUTH。
    if (info.status === 'none') throw new ApiError('NOT_LOGGED_IN', '请先登录美团经营宝')
    return info
  }

  const finishLogin = (account: { name: string; storeCount: number }) => {
    const info = session.login(account)
    // 真实数据源登录后立刻拉一次；mock 数据源启动时已经灌好快照，避免自动化测试里抢同步锁
    if (config.dataSource === 'merchant-web') {
      void sync.run().catch(() => undefined)
    }
    return info
  }

  /* ---------------- 基础 ---------------- */

  app.get('/api/health', async () => ({
    ok: true,
    version: config.adapterVersion,
    dataSource: config.dataSource,
    dbPath: deps.db.file,
    now: new Date().toISOString(),
  }))

  app.get('/api/meta', async () => {
    const timestamps = snapshots.timestamps()
    const lastSync: Record<string, string> = {}
    for (const [key, at] of Object.entries(timestamps)) {
      const module = key.split(':')[0] ?? key
      if (!lastSync[module] || at > lastSync[module]) lastSync[module] = at
    }
    const stores = snapshots.get('stores')
    const info = session.info()
    const warnings: string[] = []
    if (info.status === 'expired') warnings.push('经营宝登录已失效，数据停止更新')
    if (!stores) warnings.push('还没有同步过数据，请先登录并同步')
    if (config.dataSource === 'merchant-web' && !snapshots.get('products')) {
      warnings.push('团购商品采集尚未接入，商品页会显示空态')
    }

    const latestRun = deps.db.latestSyncRun()
    const lastSyncRun = latestRun
      ? {
          id: latestRun.id,
          status: latestRun.status as 'running' | 'done' | 'failed',
          finishedAt: latestRun.finishedAt,
          modules: JSON.parse(latestRun.modules) as SyncModuleResult[],
        }
      : undefined
    for (const warning of summarizeSyncWarnings(lastSyncRun)) {
      if (!warnings.includes(warning)) warnings.push(warning)
    }

    return {
      dataSource: config.dataSource,
      adapterVersion: config.adapterVersion,
      session: info,
      needsReauth: info.status === 'expired',
      lastSync,
      lastSyncRun,
      storeCount: stores?.value.length ?? info.account?.storeCount ?? 0,
      warnings,
      generatedAt: new Date().toISOString(),
    }
  })

  /* ---------------- 登录 ---------------- */

  app.get('/api/auth/session', async () => session.info())

  app.post('/api/auth/qr', async () => provider.startQr())

  app.get<{ Params: { id: string } }>('/api/auth/qr/:id', async (request) => {
    const result = await provider.pollQr(request.params.id)
    if (result.status === 'confirmed' && result.account) {
      finishLogin(result.account)
    }
    return result
  })

  // 兜底登录：打开一个可见浏览器窗口，用户在窗口里登录，热后端轮询登录态
  app.post('/api/auth/browser/open', async () => {
    if (!provider.openLoginWindow) {
      throw new ApiError('NOT_SUPPORTED', '当前数据源不支持浏览器窗口登录')
    }
    return provider.openLoginWindow()
  })

  // 仅 mock 数据源：模拟扫码确认（真实环境不存在这个接口）
  app.post<{ Params: { id: string } }>('/api/auth/qr/:id/confirm', async (request) => {
    if (!provider.confirmQr) throw new ApiError('NOT_SUPPORTED', '当前数据源不支持模拟扫码')
    await provider.confirmQr(request.params.id)
    return { status: 'ok' as const }
  })

  app.post<{ Body: { account?: string; password?: string } }>('/api/auth/password', async (request) => {
    const body = request.body ?? {}
    if (!body.account || !body.password) {
      throw new ApiError('BAD_REQUEST', '请填写账号和密码')
    }
    const result = await provider.password(body.account, body.password)
    if (result.status === 'ok') {
      finishLogin(result.account)
    }
    return result
  })

  app.post<{ Params: { id: string }; Body: { code?: string } }>(
    '/api/auth/challenge/:id',
    async (request) => {
      const code = request.body?.code
      if (!code) throw new ApiError('BAD_REQUEST', '请填写验证码')
      const result = await provider.submitChallenge(request.params.id, code)
      if (result.status === 'ok') {
        finishLogin(result.account)
      }
      return result
    },
  )

  app.post('/api/auth/logout', async (_request, reply) => {
    try {
      await provider.logout()
    } catch {
      // 浏览器清理失败也要让用户退出：会话与备份由 provider 内部尽量清，这里兜底只清会话
    }
    session.logout()
    return reply.code(204).send()
  })

  /**
   * 仅 mock 数据源：伪造一次失败的同步，用来验证「同步失败告警条 + 恢复」链路
   * （verify:ui 会调它；真实环境不存在这个接口）。
   */
  app.post('/api/auth/_debug/fail-sync', async () => {
    if (config.dataSource !== 'mock') {
      throw new ApiError('NOT_SUPPORTED', '只有 mock 数据源提供调试用失败接口')
    }
    const runId = randomUUID()
    const modules: SyncModuleResult[] = [
      {
        module: 'reviews',
        status: 'failed',
        rawCount: 0,
        error: 'reviews：接口可能改版（演示用失败）',
      },
    ]
    deps.db.insertSyncRun({
      id: runId,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      status: 'failed',
      modules: JSON.stringify(modules),
    })
    return { runId, status: 'failed' as const, modules }
  })

  /**
   * 仅 mock 数据源的调试接口：把会话标记为失效，用来验证
   * 「横幅提示 + 旧数据可读 + 一键重新登录」整条链路（verify:ui 会调它）。
   */
  app.post('/api/auth/_debug/expire', async () => {
    if (config.dataSource !== 'mock') {
      throw new ApiError('NOT_SUPPORTED', '只有 mock 数据源提供调试用失效接口')
    }
    session.markExpired()
    return session.info()
  })

  /**
   * 仅 mock 数据源的调试接口：只把二维码置为「已扫码、待确认」，
   * 用来验证前端「已扫码，请在手机上确认」提示（verify:ui 会调它）。
   */
  app.post<{ Params: { id: string } }>('/api/auth/_debug/qr/:id/scan', async (request) => {
    if (config.dataSource !== 'mock') {
      throw new ApiError('NOT_SUPPORTED', '只有 mock 数据源提供调试用扫码接口')
    }
    if (!provider.scanQr) throw new ApiError('NOT_SUPPORTED', '当前数据源不支持模拟扫码')
    await provider.scanQr(request.params.id)
    return { status: 'ok' as const }
  })

  /* ---------------- 只读数据 ---------------- */

  app.get('/api/overview', async (request) => {
    requireAuth()
    const range = parse(rangeSchema, (request.query as { range?: string }).range ?? '7d', 'range')
    const overview = snapshots.get(`overview:${range}`)
    const trend = snapshots.get(range === '30d' ? 'trend:30' : 'trend:14')
    const stores = snapshots.get('stores')

    // 总览快照还没同步时：门店清单可用就先展示门店，指标位显示 — 并说明原因
    if (!overview) {
      return {
        range,
        sub: `${stores?.value.length ?? 0} 家门店 · 还没有同步过运营指标，点「立即同步」拉取真实数据`,
        kpis: [
          { label: '核销额', value: '—', note: '尚未同步' },
          { label: '到店核销', value: '—', note: '尚未同步' },
          { label: '曝光人数', value: '—', note: '尚未同步' },
          { label: '访问人数', value: '—', note: '尚未同步' },
        ],
        stores: stores?.value ?? [],
        trend: { points: [], weekendDates: [] },
        updatedAt: stores?.updatedAt ?? '',
        partial: true,
      }
    }
    // 今日/近 30 天没有门店维度数据时，用门店清单补齐（指标为 0，前端标注口径）
    const storeRows = overview.value.stores.length > 0 ? overview.value.stores : (stores?.value ?? [])
    return {
      range,
      sub: overview.value.sub,
      kpis: overview.value.kpis,
      stores: storeRows,
      trend: trend?.value ?? { points: [], weekendDates: [] },
      updatedAt: latest(overview.updatedAt, trend?.updatedAt),
      partial: !trend || !snapshots.get('prices'),
    }
  })

  app.get('/api/stores', async () => {
    requireAuth()
    const items = snapshots.get('stores')
    const settings = snapshots.get('stores:settings')
    const log = snapshots.get('stores:log')
    const prices = snapshots.get('prices')
    // 用近 7 天的真实指标补全门店行（曝光 / 核销额 / 访问 / 转化率）
    const metrics = snapshots.get('overview:7d')
    const metricsById = new Map((metrics?.value.stores ?? []).map((row) => [row.id, row]))
    const merged = (items?.value ?? []).map((row) => {
      const hit = metricsById.get(row.id)
      return hit
        ? { ...row, exposure: hit.exposure, visits: hit.visits, ctr: hit.ctr, revenue: hit.revenue }
        : row
    })
    return {
      items: merged,
      settings: settings?.value ?? {
        businessHours: '09:00 – 20:00',
        cutOffMinutes: 60,
        alertBadReview: true,
        followBasePrice: false,
      },
      syncLog: log?.value ?? [],
      priceDiffs: prices ? countPriceDiffs(prices.value.rows) : 0,
      updatedAt: latest(items?.updatedAt, prices?.updatedAt),
    }
  })

  app.get('/api/schedule', async (request) => {
    requireAuth()
    const day = parse(daySchema, (request.query as { day?: string }).day ?? '0', 'day')
    const snapshot = snapshots.get(`schedule:${day}`)
    if (!snapshot) {
      const date = new Date()
      date.setDate(date.getDate() + Number(day))
      return {
        day: Number(day) as DayOffset,
        label: `${date.getMonth() + 1}月${date.getDate()}日`,
        weekday: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()],
        capacity: [],
        pending: [],
        pendingTotal: 0,
        cancelReasons: [],
        stats: { used: 0, total: 0, pending: 0, fullSlots: 0, arrivalRate: 0 },
        updatedAt: '',
      }
    }
    return {
      day: Number(day) as DayOffset,
      label: snapshot.value.label,
      weekday: snapshot.value.weekday,
      capacity: snapshot.value.capacity,
      pending: snapshot.value.pending,
      pendingTotal: snapshot.value.pendingTotal,
      cancelReasons: snapshot.value.cancelReasons,
      stats: snapshot.value.stats,
      updatedAt: snapshot.updatedAt,
    }
  })

  app.get('/api/reviews', async (request) => {
    requireAuth()
    const query = request.query as { status?: string; store?: string }
    const status = parse(statusSchema, query.status ?? 'pending', 'status')
    const list = snapshots.get(`reviews:${status}`)
    const meta = snapshots.get('reviews:meta')
    const items = (list?.value ?? []).filter((item) => (query.store ? item.store === query.store : true))
    if (!list || !meta) {
      return {
        items,
        summary: { score: 0, total: 0, bad: 0, replied: 0, replyRate: 0 },
        dist: [5, 4, 3, 2, 1].map((star) => ({ star, count: 0 })),
        reasons: [],
        updatedAt: '',
      }
    }
    return {
      items,
      summary: meta.value.summary,
      dist: meta.value.dist,
      reasons: meta.value.reasons,
      updatedAt: latest(list.updatedAt, meta.updatedAt),
    }
  })

  app.get('/api/products', async () => {
    requireAuth()
    const snapshot = snapshots.get('products')
    return { items: snapshot?.value ?? [], updatedAt: snapshot?.updatedAt ?? '' }
  })

  app.get('/api/prices', async () => {
    requireAuth()
    const snapshot = snapshots.get('prices')
    if (!snapshot) {
      return { stores: [], storeNos: [], rows: [], diffs: 0, maxGap: 0, updatedAt: '' }
    }
    return {
      stores: snapshot.value.stores,
      storeNos: snapshot.value.storeNos,
      rows: snapshot.value.rows,
      diffs: countPriceDiffs(snapshot.value.rows),
      maxGap: maxPriceGap(snapshot.value.rows),
      updatedAt: snapshot.updatedAt,
    }
  })

  /* ---------------- 同步 ---------------- */

  app.post<{ Body: { modules?: string[] } }>('/api/sync', async (request, reply) => {
    requireAuth()
    if (!session.isActive()) {
      throw new ApiError('NEEDS_REAUTH', '经营宝登录已失效，重新登录后才能同步')
    }
    const requested = request.body?.modules
    const modules = (requested && requested.length ? requested : undefined)?.filter((item): item is SyncModule =>
      ['stores', 'overview', 'trend', 'schedule', 'reviews', 'products', 'prices'].includes(item),
    )
    const started = sync.start(modules ?? undefined)
    return reply.code(202).send(started)
  })

  app.get<{ Params: { id: string } }>('/api/sync/:id', async (request) => {
    requireAuth()
    const run = sync.get(request.params.id)
    if (!run) throw new ApiError('BAD_REQUEST', '同步任务不存在')
    return run
  })

  /* ---------------- SSE（心跳 + 登录态） ---------------- */

  app.get('/api/events', (request, reply) => {
    // 只回显白名单里的 Origin。原来这里是 `request.headers.origin ?? '*'`，
    // 等于把任意网页的 origin 都回显回去——任何站点都能订阅这条会话状态流（越界读取）。
    // EventSource 不能自定义请求头，所以它得用 `?token=` 过令牌这道闸门。
    const origin = request.headers.origin
    const echoOrigin = origin && config.allowedOrigins.includes(origin) ? origin : undefined
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      ...(echoOrigin ? { 'Access-Control-Allow-Origin': echoOrigin, Vary: 'Origin' } : {}),
    })
    const send = (event: string, data: unknown) => {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    }
    send('session', session.info())
    const timer = setInterval(() => send('session', session.info()), 15_000)
    request.raw.on('close', () => clearInterval(timer))
  })

  // 供测试/调试：拿到当前二维码状态（不轮询时用）
  app.get<{ Params: { id: string } }>('/api/auth/qr/:id/peek', async (request): Promise<QrStatusResponse> => {
    return provider.pollQr(request.params.id)
  })
}
