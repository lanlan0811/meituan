import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, type CreatedApp } from './server'

const cleanups: Array<() => Promise<void>> = []
/** 本地 API 令牌：后端除 /api/health 外都要求它，测试里统一带上 */
let apiToken = ''

interface InjectArgs {
  method?: 'GET' | 'POST'
  url: string
  payload?: unknown
  headers?: Record<string, string>
}

function inject(app: FastifyInstance, options: InjectArgs) {
  // 显式逐字段传参（不要 spread options）：spread 会让 fastify 的 inject 重载推断失效
  return app.inject({
    method: options.method ?? 'GET',
    url: options.url,
    ...(options.payload === undefined ? {} : { payload: options.payload as object }),
    headers: { 'x-api-token': apiToken, ...(options.headers ?? {}) },
  })
}

async function makeApp(): Promise<CreatedApp & { dataDir: string }> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'dental-ops-test-'))
  const created = await createApp({ dataDir, port: 0 })
  apiToken = created.ctx.apiToken
  cleanups.push(async () => {
    await created.app.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  return { ...created, dataDir }
}

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.()
})

async function loginByQr(app: CreatedApp['app']) {
  const started = await inject(app, { method: 'POST', url: '/api/auth/qr', payload: {} })
  expect(started.statusCode).toBe(200)
  const qr = started.json<{ challengeId: string; image: string }>()
  expect(qr.image.startsWith('data:image/svg+xml')).toBe(true)

  const pending = await inject(app, { method: 'GET', url: `/api/auth/qr/${qr.challengeId}` })
  expect(pending.json<{ status: string }>().status).toBe('pending')

  await inject(app, { method: 'POST', url: `/api/auth/qr/${qr.challengeId}/confirm`, payload: {} })
  const confirmed = await inject(app, { method: 'GET', url: `/api/auth/qr/${qr.challengeId}` })
  expect(confirmed.json<{ status: string }>().status).toBe('confirmed')
}

describe('健康检查与登录态', () => {
  it('未登录时数据接口返回 401，登录后可用', async () => {
    const { app } = await makeApp()

    const health = await inject(app, { method: 'GET', url: '/api/health' })
    expect(health.statusCode).toBe(200)
    expect(health.json<{ dataSource: string }>().dataSource).toBe('mock')

    const blocked = await inject(app, { method: 'GET', url: '/api/overview?range=7d' })
    expect(blocked.statusCode).toBe(401)
    expect(blocked.json<{ error: { code: string } }>().error.code).toBe('NOT_LOGGED_IN')

    await loginByQr(app)

    const session = await inject(app, { method: 'GET', url: '/api/auth/session' })
    expect(session.json<{ loggedIn: boolean }>().loggedIn).toBe(true)

    const overview = await inject(app, { method: 'GET', url: '/api/overview?range=7d' })
    expect(overview.statusCode).toBe(200)
    const body = overview.json<{ kpis: unknown[]; stores: unknown[]; trend: { points: unknown[] } }>()
    expect(body.kpis).toHaveLength(4)
    expect(body.stores).toHaveLength(5)
    expect(body.trend.points).toHaveLength(14)
  })

  it('账号密码登录：普通账号直接成功，captcha 账号需要验证码', async () => {
    const { app } = await makeApp()

    const ok = await inject(app, {
      method: 'POST',
      url: '/api/auth/password',
      payload: { account: 'chenmo', password: 'secret123' },
    })
    expect(ok.statusCode).toBe(200)
    expect(ok.json<{ status: string }>().status).toBe('ok')

    await inject(app, { method: 'POST', url: '/api/auth/logout' })

    const needCode = await inject(app, {
      method: 'POST',
      url: '/api/auth/password',
      payload: { account: 'captcha-user', password: 'secret123' },
    })
    const challenge = needCode.json<{ status: string; challengeId: string; type: string; image: string }>()
    expect(challenge.status).toBe('challenge')
    expect(challenge.type).toBe('captcha')
    expect(challenge.image.startsWith('data:image/svg+xml')).toBe(true)

    const wrong = await inject(app, {
      method: 'POST',
      url: `/api/auth/challenge/${challenge.challengeId}`,
      payload: { code: '0000' },
    })
    expect(wrong.json<{ status: string }>().status).toBe('challenge')

    const right = await inject(app, {
      method: 'POST',
      url: `/api/auth/challenge/${challenge.challengeId}`,
      payload: { code: '1234' },
    })
    expect(right.json<{ status: string }>().status).toBe('ok')
  })

  it('登出后再访问数据接口会被拦回 401', async () => {
    const { app } = await makeApp()
    await loginByQr(app)

    const logout = await inject(app, { method: 'POST', url: '/api/auth/logout' })
    expect(logout.statusCode).toBe(204)

    const blocked = await inject(app, { method: 'GET', url: '/api/stores' })
    expect(blocked.statusCode).toBe(401)
  })

  it('登录态落库：换一个进程实例（同一 dataDir）仍然是登录的', async () => {
    const first = await makeApp()
    await loginByQr(first.app)
    const dataDir = first.dataDir
    await first.app.close()

    const second = await createApp({ dataDir, port: 0 })
    cleanups.push(async () => {
      await second.app.close()
      rmSync(dataDir, { recursive: true, force: true })
    })
    const session = await inject(second.app, { method: 'GET', url: '/api/auth/session' })
    expect(session.json<{ loggedIn: boolean }>().loggedIn).toBe(true)
  })
})

describe('数据接口', () => {
  it('5 个页面用到的接口都返回与前端类型一致的结构', async () => {
    const { app } = await makeApp()
    await loginByQr(app)

    const stores = await inject(app, { method: 'GET', url: '/api/stores' })
    expect(stores.statusCode).toBe(200)
    const storesBody = stores.json<{ items: unknown[]; syncLog: unknown[]; priceDiffs: number }>()
    expect(storesBody.items).toHaveLength(5)
    expect(storesBody.syncLog.length).toBeGreaterThan(0)
    expect(storesBody.priceDiffs).toBe(8)

    const schedule = await inject(app, { method: 'GET', url: '/api/schedule?day=0' })
    const scheduleBody = schedule.json<{ capacity: unknown[]; pending: unknown[]; cancelReasons: unknown[] }>()
    expect(scheduleBody.capacity).toHaveLength(5)
    expect(scheduleBody.pending).toHaveLength(5)
    expect(scheduleBody.cancelReasons.length).toBeGreaterThan(0)

    const reviews = await inject(app, { method: 'GET', url: '/api/reviews?status=pending' })
    expect(reviews.json<{ items: unknown[] }>().items).toHaveLength(3)

    const prices = await inject(app, { method: 'GET', url: '/api/prices' })
    const pricesBody = prices.json<{ rows: unknown[]; diffs: number; maxGap: number }>()
    expect(pricesBody.rows).toHaveLength(6)
    expect(pricesBody.diffs).toBe(8)
    expect(pricesBody.maxGap).toBe(100)

    const products = await inject(app, { method: 'GET', url: '/api/products' })
    expect(products.json<{ items: unknown[] }>().items).toHaveLength(6)

    const meta = await inject(app, { method: 'GET', url: '/api/meta' })
    const metaBody = meta.json<{ lastSync: Record<string, string>; storeCount: number }>()
    expect(metaBody.storeCount).toBe(5)
    expect(Object.keys(metaBody.lastSync).length).toBeGreaterThan(3)
  })

  it('bad 参数返回 400', async () => {
    const { app } = await makeApp()
    await loginByQr(app)
    const res = await inject(app, { method: 'GET', url: '/api/overview?range=90d' })
    expect(res.statusCode).toBe(400)
  })
})

describe('店铺筛选', () => {
  it('总览按店返回 KPI / 门店行 / 单店趋势，并带 scope', async () => {
    const { app } = await makeApp()
    await loginByQr(app)

    const res = await inject(app, { method: 'GET', url: '/api/overview?range=7d&storeId=nanshan' })
    expect(res.statusCode).toBe(200)
    const body = res.json<{
      sub: string
      kpis: Array<{ label: string; value: string; unit?: string; note?: string }>
      stores: Array<{ id: string; name: string }>
      trend: { points: unknown[] }
      partial: boolean
      scope?: { storeId: string; storeName: string; metrics: boolean; trend: boolean }
    }>()
    expect(body.stores).toHaveLength(1)
    expect(body.stores[0]?.id).toBe('nanshan')
    expect(body.kpis.map((item) => item.label)).toEqual(['核销额', '到店核销', '曝光人数', '门店评分'])
    expect(body.kpis[0]?.value).toBe('¥68,420')
    expect(body.kpis[1]?.value).toBe('180')
    expect(body.trend.points).toHaveLength(14)
    expect(body.sub).toContain('南山旗舰店')
    expect(body.partial).toBe(false)
    expect(body.scope).toEqual({
      storeId: 'nanshan',
      storeName: '南山旗舰店',
      metrics: true,
      trend: true,
    })
  })

  it('未知门店 / 非法 storeId 返回 400', async () => {
    const { app } = await makeApp()
    await loginByQr(app)

    const missing = await inject(app, { method: 'GET', url: '/api/overview?range=7d&storeId=nope' })
    expect(missing.statusCode).toBe(400)
    expect(missing.json<{ error: { code: string } }>().error.code).toBe('BAD_REQUEST')

    const empty = await inject(app, { method: 'GET', url: '/api/overview?range=7d&storeId=' })
    // 空串按未筛选处理，返回全部门店
    expect(empty.statusCode).toBe(200)
    expect(empty.json<{ stores: unknown[] }>().stores).toHaveLength(5)
  })

  it('评价按店收敛列表与汇总，不用账户级数字', async () => {
    const { app } = await makeApp()
    await loginByQr(app)

    const pending = await inject(app, {
      method: 'GET',
      url: '/api/reviews?status=pending&storeId=nanshan',
    })
    const pendingBody = pending.json<{
      items: Array<{ id: string; store: string }>
      summary: { score: number; total: number; bad: number; replied: number; replyRate: number }
      dist: Array<{ star: number; count: number }>
      reasons: unknown[]
    }>()
    expect(pendingBody.items).toHaveLength(1)
    expect(pendingBody.items[0]?.store).toBe('南山旗舰店')
    expect(pendingBody.summary.total).toBe(36)
    expect(pendingBody.summary.score).toBe(4.67)
    expect(pendingBody.summary.bad).toBe(2)
    expect(pendingBody.summary.replied).toBe(33)
    expect(pendingBody.dist.reduce((sum, item) => sum + item.count, 0)).toBe(36)
    expect(pendingBody.reasons.length).toBeGreaterThan(0)

    const replied = await inject(app, {
      method: 'GET',
      url: '/api/reviews?status=replied&storeId=futian',
    })
    const repliedBody = replied.json<{ items: unknown[]; summary: { total: number } }>()
    expect(repliedBody.items).toHaveLength(1)
    expect(repliedBody.summary.total).toBe(29)

    // 不带筛选时仍是账户口径
    const account = await inject(app, { method: 'GET', url: '/api/reviews?status=pending' })
    const accountBody = account.json<{ items: unknown[]; summary: { total: number } }>()
    expect(accountBody.items).toHaveLength(3)
    expect(accountBody.summary.total).toBe(128)
  })

  it('没有门店维度数据时返回占位卡，不混账户级数字', async () => {
    const { app, ctx } = await makeApp()
    await loginByQr(app)

    // 模拟真实通道：今日/近 30 天只采账户级，没有门店行
    const today = ctx.snapshots.get('overview:today')
    expect(today).not.toBeNull()
    ctx.snapshots.put('overview:today', { ...today!.value, stores: [] })

    const res = await inject(app, { method: 'GET', url: '/api/overview?range=today&storeId=nanshan' })
    const body = res.json<{
      kpis: Array<{ value: string }>
      stores: unknown[]
      partial: boolean
      scope: { metrics: boolean; trend: boolean }
    }>()
    expect(body.stores).toHaveLength(0)
    expect(body.kpis).toHaveLength(4)
    expect(body.kpis.every((item) => item.value === '—')).toBe(true)
    expect(body.partial).toBe(true)
    expect(body.scope).toMatchObject({ metrics: false, trend: false })
  })

  it('旧快照没有 byStore 时按筛选后的列表兜底', async () => {
    const { app, ctx } = await makeApp()
    await loginByQr(app)

    const meta = ctx.snapshots.get('reviews:meta')
    expect(meta).not.toBeNull()
    ctx.snapshots.put('reviews:meta', { ...meta!.value, byStore: undefined })

    const res = await inject(app, {
      method: 'GET',
      url: '/api/reviews?status=pending&storeId=nanshan',
    })
    const body = res.json<{
      items: unknown[]
      summary: { total: number; score: number; bad: number; replied: number; replyRate: number }
      dist: Array<{ star: number; count: number }>
      reasons: unknown[]
    }>()
    expect(body.items).toHaveLength(1)
    expect(body.summary).toMatchObject({ total: 1, score: 2, bad: 1, replied: 0, replyRate: 0 })
    expect(body.dist.reduce((sum, item) => sum + item.count, 0)).toBe(1)
    expect(body.reasons).toEqual([])
  })

  it('兼容旧参数 store=<门店名>，未知门店 400', async () => {
    const { app } = await makeApp()
    await loginByQr(app)

    const legacy = await inject(app, {
      method: 'GET',
      url: `/api/reviews?status=pending&store=${encodeURIComponent('南山旗舰店')}`,
    })
    expect(legacy.statusCode).toBe(200)
    const legacyBody = legacy.json<{ items: unknown[]; summary: { total: number } }>()
    expect(legacyBody.items).toHaveLength(1)
    expect(legacyBody.summary.total).toBe(36)

    const missing = await inject(app, {
      method: 'GET',
      url: '/api/reviews?status=pending&storeId=nope',
    })
    expect(missing.statusCode).toBe(400)
  })
})

describe('会话失效与恢复', () => {
  it('失效后旧数据仍可读、meta 标记 needsReauth、同步被拒', async () => {
    const { app } = await makeApp()
    await loginByQr(app)

    const expired = await inject(app, { method: 'POST', url: '/api/auth/_debug/expire', payload: {} })
    expect(expired.statusCode).toBe(200)
    expect(expired.json<{ status: string }>().status).toBe('expired')

    const session = await inject(app, { method: 'GET', url: '/api/auth/session' })
    expect(session.json<{ loggedIn: boolean }>().loggedIn).toBe(false)

    // 只读接口继续可用（展示最后一次快照）
    const overview = await inject(app, { method: 'GET', url: '/api/overview?range=7d' })
    expect(overview.statusCode).toBe(200)
    expect(overview.json<{ stores: unknown[] }>().stores).toHaveLength(5)

    const meta = await inject(app, { method: 'GET', url: '/api/meta' })
    const metaBody = meta.json<{ needsReauth: boolean; warnings: string[] }>()
    expect(metaBody.needsReauth).toBe(true)
    expect(metaBody.warnings.join(' ')).toContain('登录已失效')

    // 同步属于「需要活跃会话」的操作
    const sync = await inject(app, { method: 'POST', url: '/api/sync', payload: {} })
    expect(sync.statusCode).toBe(409)
    expect(sync.json<{ error: { code: string } }>().error.code).toBe('NEEDS_REAUTH')
  })

  it('重新登录后恢复：横幅消失、同步可用', async () => {
    const { app } = await makeApp()
    await loginByQr(app)
    await inject(app, { method: 'POST', url: '/api/auth/_debug/expire', payload: {} })

    await loginByQr(app)
    const meta = await inject(app, { method: 'GET', url: '/api/meta' })
    expect(meta.json<{ needsReauth: boolean }>().needsReauth).toBe(false)

    const sync = await inject(app, { method: 'POST', url: '/api/sync', payload: {} })
    expect(sync.statusCode).toBe(202)
  })

  it('调试失效接口只对 mock 数据源开放', async () => {
    const first = await makeApp()
    await loginByQr(first.app)
    // 同一个 dataDir 换成真实数据源后，接口应返回 NOT_SUPPORTED
    const merchant = await createApp({ dataDir: first.dataDir, port: 0, dataSource: 'merchant-web' })
    cleanups.push(async () => {
      await merchant.app.close()
    })
    const res = await inject(merchant.app, { method: 'POST', url: '/api/auth/_debug/expire', payload: {} })
    expect(res.statusCode).toBe(501)
    expect(res.json<{ error: { code: string } }>().error.code).toBe('NOT_SUPPORTED')
  })
})

describe('同步', () => {
  it('POST /api/sync 立刻返回 runId，轮询到 done', async () => {
    const { app } = await makeApp()
    await loginByQr(app)

    const started = await inject(app, { method: 'POST', url: '/api/sync', payload: {} })
    expect(started.statusCode).toBe(202)
    const { runId } = started.json<{ runId: string }>()

    let status = 'running'
    for (let i = 0; i < 40 && status === 'running'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      const run = await inject(app, { method: 'GET', url: `/api/sync/${runId}` })
      status = run.json<{ status: string }>().status
    }
    expect(status).toBe('done')
  })
})

describe('同步健康度（/api/meta）', () => {
  it('mock 同步成功后 lastSyncRun 为 done，且只跑已实现的模块', async () => {
    const { app } = await makeApp()
    await loginByQr(app)

    const started = await inject(app, { method: 'POST', url: '/api/sync', payload: {} })
    const { runId } = started.json<{ runId: string }>()
    for (let i = 0; i < 40; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      const run = await inject(app, { method: 'GET', url: `/api/sync/${runId}` })
      if (run.json<{ status: string }>().status !== 'running') break
    }

    const meta = await inject(app, { method: 'GET', url: '/api/meta' })
    const body = meta.json<{ lastSyncRun?: { status: string; modules: unknown[] } }>()
    expect(body.lastSyncRun?.status).toBe('done')
    // 默认只跑已实现的模块（schedule / prices 未接入，不再放进每次同步）
    expect(body.lastSyncRun?.modules.length).toBeGreaterThanOrEqual(5)
    expect(body.lastSyncRun?.modules.length).toBeLessThan(7)
  })

  it('最近一次同步失败会进入 meta.warnings（前端可展示）', async () => {
    const { app, ctx } = await makeApp()
    await loginByQr(app)

    ctx.db.insertSyncRun({
      id: 'failed-run',
      startedAt: new Date(Date.now() + 1000).toISOString(),
      status: 'failed',
      modules: JSON.stringify([
        { module: 'reviews', status: 'failed', rawCount: 0, error: 'reviews：等待响应超时' },
      ]),
    })

    const meta = await inject(app, { method: 'GET', url: '/api/meta' })
    const body = meta.json<{ warnings: string[] }>()
    expect(body.warnings).toContain('reviews：等待响应超时')
  })
})
