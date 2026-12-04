import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  MutationRecord,
  MutationsResponse,
  WriteCapabilitiesResponse,
  WriteResponse,
} from '../../shared/domain'
import { cleanupAll, inject, login, makeApp, reopenApp } from './testing'
import { interpolateBody, recordedUpstreamCount, writeEndpoint } from './writes/merchant'
import { replyParams } from './writes/reviews'

afterEach(async () => {
  delete process.env.WRITE_ENDPOINTS_FILE
  await cleanupAll()
})

const json = (value: unknown) => JSON.stringify(value)

type TestCtx = Awaited<ReturnType<typeof makeApp>>['ctx']

async function snapshotTriple(ctx: TestCtx) {
  const { snapshots } = ctx
  return {
    pending: snapshots.get('reviews:pending')?.value,
    replied: snapshots.get('reviews:replied')?.value,
    meta: snapshots.get('reviews:meta')?.value,
  }
}

async function pollSync(app: FastifyInstance) {
  const started = await inject(app, { method: 'POST', url: '/api/sync', payload: {} })
  const runId = started.json<{ runId: string }>().runId
  for (let i = 0; i < 60; i += 1) {
    const run = await inject(app, { url: `/api/sync/${runId}` })
    if (run.json<{ status: string }>().status !== 'running') return
    await new Promise((resolve) => setTimeout(resolve, 30))
  }
}

describe('写能力清单', () => {
  it('mock：7 个操作全部启用且可撤销', async () => {
    const { app } = await makeApp()
    await login(app)

    const res = await inject(app, { url: '/api/writes/capabilities' })
    expect(res.statusCode).toBe(200)
    const body = res.json<WriteCapabilitiesResponse>()
    expect(body.dataSource).toBe('mock')
    expect(body.totalUpstream).toBe(7)
    expect(body.recordedUpstream).toBeGreaterThanOrEqual(1)
    expect(body.items).toHaveLength(7)
    expect(body.items.every((item) => item.enabled)).toBe(true)
    expect(body.items.every((item) => item.reversible)).toBe(true)
    expect(body.items.map((item) => item.id)).toEqual([
      'review.reply',
      'review.batch-reply',
      'store.accepting',
      'product.create',
      'product.update',
      'price.update',
      'price.align',
    ])
  })

  it('真实通道：已录制的 review.reply 可用，其余禁用并带原因', async () => {
    const { app, ctx } = await makeApp({ dataSource: 'merchant-web' })
    ctx.session.login({ name: '美团经营宝', storeCount: 0 })

    const res = await inject(app, { url: '/api/writes/capabilities' })
    const body = res.json<WriteCapabilitiesResponse>()
    expect(body.dataSource).toBe('merchant-web')
    // 2026-12-04 录到了回复接口，其余 6 个仍是未录制
    expect(body.recordedUpstream).toBe(1)
    expect(body.totalUpstream).toBe(7)
    expect(body.items).toHaveLength(7)

    const reply = body.items.find((item) => item.id === 'review.reply')
    expect(reply?.enabled).toBe(true)
    expect(reply?.disabledReason).toBeUndefined()
    expect(reply?.reversible).toBe(false)

    const others = body.items.filter((item) => item.id !== 'review.reply')
    expect(others).toHaveLength(6)
    expect(others.every((item) => !item.enabled)).toBe(true)
    expect(others.every((item) => Boolean(item.disabledReason))).toBe(true)
    expect(others.find((item) => item.id === 'store.accepting')?.disabledReason).toContain('probe:write')
    expect(body.items.every((item) => !item.reversible)).toBe(true)
  })
})

describe('评价回复与撤销', () => {
  it('回复：待回复 3→2、已回复 +1、meta 同步；撤销后三份快照完全一致', async () => {
    const app = await makeApp()
    await login(app.app)
    const before = await snapshotTriple(app.ctx)

    const res = await inject(app.app, {
      method: 'POST',
      url: '/api/writes/review.reply',
      payload: { reviewId: 'r1', text: '很抱歉让您久等了，我们已把周末新客改约到 09:00。' },
    })
    expect(res.statusCode).toBe(200)
    const record = res.json<WriteResponse>().records[0]!
    expect(record.status).toBe('applied')
    expect(record.reversible).toBe(true)
    expect(record.undoable).toBe(true)
    expect(record.dataSource).toBe('mock')

    const pending = await inject(app.app, { url: '/api/reviews?status=pending' })
    expect(pending.json<{ items: unknown[] }>().items).toHaveLength(2)
    const replied = await inject(app.app, { url: '/api/reviews?status=replied' })
    expect(replied.json<{ items: unknown[] }>().items).toHaveLength(3)

    const meta = app.ctx.snapshots.get('reviews:meta')!.value
    expect(meta.summary.replied).toBe(120)
    expect(meta.summary.replyRate).toBe(Math.round((120 / meta.summary.total) * 100))
    expect(meta.byStore?.nanshan?.summary.replied).toBe(34)

    const undo = await inject(app.app, { method: 'POST', url: `/api/writes/${record.id}/undo`, payload: {} })
    expect(undo.statusCode).toBe(200)
    expect(undo.json<{ original: MutationRecord }>().original.status).toBe('undone')

    const after = await snapshotTriple(app.ctx)
    expect(json(after)).toBe(json(before))

    const history = await inject(app.app, { url: '/api/writes' })
    const items = history.json<MutationsResponse>().items
    expect(items.some((item) => item.op === 'system.undo' && item.undoOf === record.id)).toBe(true)
    expect(items.find((item) => item.id === record.id)?.status).toBe('undone')
    expect(history.json<MutationsResponse>().undoableCount).toBe(0)
  })

  it('冲突：撤销较早记录 409，先撤销后面的再撤销即可', async () => {
    const { app } = await makeApp()
    await login(app)

    const first = await inject(app, {
      method: 'POST',
      url: '/api/writes/review.reply',
      payload: { reviewId: 'r1', text: '第一条回复内容' },
    })
    const firstId = first.json<WriteResponse>().records[0]!.id

    const second = await inject(app, {
      method: 'POST',
      url: '/api/writes/review.reply',
      payload: { reviewId: 'r2', text: '第二条回复内容' },
    })
    const secondId = second.json<WriteResponse>().records[0]!.id

    const blocked = await inject(app, { method: 'POST', url: `/api/writes/${firstId}/undo`, payload: {} })
    expect(blocked.statusCode).toBe(409)
    expect(blocked.json<{ error: { code: string; message: string } }>().error.code).toBe('CONFLICT')
    expect(blocked.json<{ error: { message: string } }>().error.message).toContain('先撤销后面的操作')

    const history = await inject(app, { url: '/api/writes' })
    const stale = history.json<MutationsResponse>().items.find((item) => item.id === firstId)
    expect(stale?.undoable).toBe(false)
    expect(stale?.undoBlockedReason).toContain('之后又有新的修改')

    const undoSecond = await inject(app, { method: 'POST', url: `/api/writes/${secondId}/undo`, payload: {} })
    expect(undoSecond.statusCode).toBe(200)

    const undoFirst = await inject(app, { method: 'POST', url: `/api/writes/${firstId}/undo`, payload: {} })
    expect(undoFirst.statusCode).toBe(200)

    const pending = await inject(app, { url: '/api/reviews?status=pending' })
    expect(pending.json<{ items: unknown[] }>().items).toHaveLength(3)
  })

  it('校验：空文案 400、未知评价 400、已回复 409、批量重复 400', async () => {
    const { app } = await makeApp()
    await login(app)

    const empty = await inject(app, {
      method: 'POST',
      url: '/api/writes/review.reply',
      payload: { reviewId: 'r1', text: '   ' },
    })
    expect(empty.statusCode).toBe(400)

    const unknown = await inject(app, {
      method: 'POST',
      url: '/api/writes/review.reply',
      payload: { reviewId: 'nope', text: '有内容的回复' },
    })
    expect(unknown.statusCode).toBe(400)

    await inject(app, {
      method: 'POST',
      url: '/api/writes/review.reply',
      payload: { reviewId: 'r1', text: '第一次回复' },
    })
    const again = await inject(app, {
      method: 'POST',
      url: '/api/writes/review.reply',
      payload: { reviewId: 'r1', text: '第二次回复' },
    })
    expect(again.statusCode).toBe(409)
    expect(again.json<{ error: { code: string } }>().error.code).toBe('CONFLICT')

    const dup = await inject(app, {
      method: 'POST',
      url: '/api/writes/review.batch-reply',
      payload: { reviewIds: ['r2', 'r2'], text: '批量回复内容' },
    })
    expect(dup.statusCode).toBe(400)
  })

  it('批量回复：mock 原子化一条记录，一次撤销全部恢复', async () => {
    const testApp = await makeApp()
    const app = testApp.app
    await login(app)
    const before = await snapshotTriple(testApp.ctx)

    const res = await inject(app, {
      method: 'POST',
      url: '/api/writes/review.batch-reply',
      payload: { reviewIds: ['r1', 'r2'], text: '感谢反馈，我们已经在改进排班与价格公示。' },
    })
    expect(res.statusCode).toBe(200)
    const records = res.json<WriteResponse>().records
    expect(records).toHaveLength(1)
    expect(records[0]?.summary).toContain('2 条')

    const pending = await inject(app, { url: '/api/reviews?status=pending' })
    expect(pending.json<{ items: unknown[] }>().items).toHaveLength(1)
    const replied = await inject(app, { url: '/api/reviews?status=replied' })
    expect(replied.json<{ items: unknown[] }>().items).toHaveLength(4)

    const undo = await inject(app, { method: 'POST', url: `/api/writes/${records[0]!.id}/undo`, payload: {} })
    expect(undo.statusCode).toBe(200)
    expect(json(await snapshotTriple(testApp.ctx))).toBe(json(before))
  })
})

describe('商品与价格', () => {
  it('新建套餐：商品 +1、价格矩阵 +1 行；撤销后消失', async () => {
    const { app } = await makeApp()
    await login(app)

    const res = await inject(app, {
      method: 'POST',
      url: '/api/writes/product.create',
      payload: { name: '牙周护理套餐', description: '洁牙 · 含牙周检查', price: 168, stock: 20, storeIds: ['nanshan', 'futian'] },
    })
    expect(res.statusCode).toBe(200)
    const record = res.json<WriteResponse>().records[0]!

    const products = await inject(app, { url: '/api/products' })
    const items = products.json<{ items: Array<{ id: string; name: string; coverage: number }> }>().items
    expect(items).toHaveLength(7)
    expect(items.at(-1)).toMatchObject({ name: '牙周护理套餐', coverage: 2 })

    const prices = await inject(app, { url: '/api/prices' })
    const rows = prices.json<{ rows: Array<{ name: string; basePrice: number; stores: Array<number | null> }> }>().rows
    expect(rows).toHaveLength(7)
    expect(rows.at(-1)).toMatchObject({ name: '牙周护理套餐', basePrice: 168 })
    expect(rows.at(-1)?.stores).toEqual([168, 168, null, null, null])

    await inject(app, { method: 'POST', url: `/api/writes/${record.id}/undo`, payload: {} })
    expect((await inject(app, { url: '/api/products' })).json<{ items: unknown[] }>().items).toHaveLength(6)
    expect((await inject(app, { url: '/api/prices' })).json<{ rows: unknown[] }>().rows).toHaveLength(6)
  })

  it('编辑套餐：改名同步价格行名称，库存补货解除预警；撤销恢复', async () => {
    const { app } = await makeApp()
    await login(app)

    const res = await inject(app, {
      method: 'POST',
      url: '/api/writes/product.update',
      payload: { productId: 'p3', name: '3M 树脂补牙（首颗·进口）', stock: 60 },
    })
    expect(res.statusCode).toBe(200)
    const record = res.json<WriteResponse>().records[0]!

    const products = (await inject(app, { url: '/api/products' })).json<{
      items: Array<{ id: string; name: string; stock: number | null; status: string }>
    }>().items
    const p3 = products.find((item) => item.id === 'p3')!
    expect(p3.name).toBe('3M 树脂补牙（首颗·进口）')
    expect(p3.stock).toBe(60)
    expect(p3.status).toBe('on')

    const rows = (await inject(app, { url: '/api/prices' })).json<{ rows: Array<{ id: string; name: string }> }>().rows
    expect(rows.find((row) => row.id === 'm3')?.name).toBe('3M 树脂补牙（首颗·进口）')

    await inject(app, { method: 'POST', url: `/api/writes/${record.id}/undo`, payload: {} })
    const restored = (await inject(app, { url: '/api/prices' })).json<{ rows: Array<{ id: string; name: string }> }>().rows
    expect(restored.find((row) => row.id === 'm3')?.name).toBe('3M 树脂补牙（首颗）')
  })

  it('改价：同步覆盖率、基准店改价同步 basePrice、基准店不允许下架', async () => {
    const { app } = await makeApp()
    await login(app)

    const unlist = await inject(app, {
      method: 'POST',
      url: '/api/writes/price.update',
      payload: { rowId: 'm1', store: '南山旗舰店', price: 79 },
    })
    expect(unlist.statusCode).toBe(200)
    const prices = (await inject(app, { url: '/api/prices' })).json<{
      rows: Array<{ id: string; basePrice: number; stores: Array<number | null> }>
      diffs: number
    }>()
    expect(prices.rows.find((row) => row.id === 'm1')?.basePrice).toBe(79)
    expect(prices.rows.find((row) => row.id === 'm1')?.stores[0]).toBe(79)

    // 龙华未上架 → 上架后 coverage 4→5
    const listLonghua = await inject(app, {
      method: 'POST',
      url: '/api/writes/price.update',
      payload: { rowId: 'm4', store: '龙华壹城店', price: 128 },
    })
    expect(listLonghua.statusCode).toBe(200)
    const products = (await inject(app, { url: '/api/products' })).json<{
      items: Array<{ id: string; coverage: number }>
    }>().items
    expect(products.find((item) => item.id === 'p4')?.coverage).toBe(5)

    const blocked = await inject(app, {
      method: 'POST',
      url: '/api/writes/price.update',
      payload: { rowId: 'm4', store: '南山旗舰店', price: null },
    })
    expect(blocked.statusCode).toBe(400)
    expect(blocked.json<{ error: { message: string } }>().error.message).toContain('基准店')

    const unchanged = await inject(app, {
      method: 'POST',
      url: '/api/writes/price.update',
      payload: { rowId: 'm2', store: '南山旗舰店', price: 199 },
    })
    expect(unchanged.statusCode).toBe(400)
  })

  it('以基准店对齐：全列归零、单列只改该店、无差异 400', async () => {
    const { app } = await makeApp()
    await login(app)

    const single = await inject(app, {
      method: 'POST',
      url: '/api/writes/price.align',
      payload: { store: '罗湖口岸店' },
    })
    expect(single.statusCode).toBe(200)
    const afterSingle = (await inject(app, { url: '/api/prices' })).json<{
      rows: Array<{ stores: Array<number | null> }>
      diffs: number
    }>()
    // 罗湖列（index 3）已对齐，其他列仍有差异
    expect(afterSingle.diffs).toBeGreaterThan(0)
    for (const row of afterSingle.rows) {
      const price = row.stores[3]
      if (price !== null) expect(price).toBe(row.stores[0])
    }

    const all = await inject(app, { method: 'POST', url: '/api/writes/price.align', payload: {} })
    expect(all.statusCode).toBe(200)
    const afterAll = (await inject(app, { url: '/api/prices' })).json<{ diffs: number }>()
    expect(afterAll.diffs).toBe(0)

    const none = await inject(app, { method: 'POST', url: '/api/writes/price.align', payload: {} })
    expect(none.statusCode).toBe(400)

    const baseStore = await inject(app, {
      method: 'POST',
      url: '/api/writes/price.align',
      payload: { store: '南山旗舰店' },
    })
    expect(baseStore.statusCode).toBe(400)
  })

  it('接单开关可撤销', async () => {
    const { app } = await makeApp()
    await login(app)

    const res = await inject(app, {
      method: 'POST',
      url: '/api/writes/store.accepting',
      payload: { storeId: 'luohu', accepting: false },
    })
    expect(res.statusCode).toBe(200)
    const record = res.json<WriteResponse>().records[0]!

    const stores = (await inject(app, { url: '/api/stores' })).json<{
      items: Array<{ id: string; accepting: boolean }>
    }>().items
    expect(stores.find((store) => store.id === 'luohu')?.accepting).toBe(false)

    const undo = await inject(app, { method: 'POST', url: `/api/writes/${record.id}/undo`, payload: {} })
    expect(undo.statusCode).toBe(200)
    const restored = (await inject(app, { url: '/api/stores' })).json<{
      items: Array<{ id: string; accepting: boolean }>
    }>().items
    expect(restored.find((store) => store.id === 'luohu')?.accepting).toBe(true)
  })
})

describe('回放模板渲染', () => {
  it('占位符按模板要求的类型输出：number / bool / string / 默认', () => {
    const params = {
      reviewId: '3589679186',
      text: '感谢您的反馈',
      storeId: '500263599',
      accepting: 'true',
      price: null,
    }
    const body = interpolateBody(
      {
        reviewId: '{{reviewId:number}}',
        shopIdStr: '{{storeId}}',
        content: '{{text}}',
        accept: '{{accepting:bool}}',
        missing: '{{nope}}',
        note: '第 {{reviewId}} 号评价',
      },
      params,
    )
    expect(body).toEqual({
      reviewId: 3589679186,
      shopIdStr: '500263599',
      content: '感谢您的反馈',
      accept: true,
      missing: '',
      note: '第 3589679186 号评价',
    })
  })

  it('随仓库发布的配置里 review.reply 已录制，模板能拼出经营宝要的 body', () => {
    const spec = writeEndpoint('review.reply')
    expect(spec).toBeTruthy()
    expect(spec?.method).toBe('POST')
    expect(spec?.path).toContain('/review/app/reply/ajax/reviewreply')
    expect(recordedUpstreamCount()).toBeGreaterThanOrEqual(1)

    const body = interpolateBody(spec?.body, {
      text: '感谢反馈，我们会改进卫生细节',
      storeId: '500263599',
      reviewId: '3589679186',
    })
    expect(body).toEqual({
      clientType: 1,
      platform: 0,
      content: '感谢反馈，我们会改进卫生细节',
      replyId: 0,
      shopIdStr: '500263599',
      reviewId: 3589679186,
      userId: 0,
    })
  })

  it('回复模板参数带上评价所属门店（经营宝要 shopIdStr）', async () => {
    const { app, ctx } = await makeApp()
    await login(app)
    const params = replyParams(
      { config: ctx.config, snapshots: ctx.snapshots, settings: ctx.settings, session: ctx.session, provider: ctx.provider },
      { reviewId: 'r1', text: '测试文案' },
    )
    expect(params).toMatchObject({ reviewId: 'r1', text: '测试文案', storeId: 'nanshan', storeNo: '88421093' })
    expect(params.storeName).toBe('南山旗舰店')
  })
})
describe('真实通道门禁', () => {
  it('未录制：上游操作 501 且不产生审计；本地设置照常可用', async () => {
    const { app, ctx } = await makeApp({ dataSource: 'merchant-web' })
    ctx.session.login({ name: '美团经营宝', storeCount: 0 })

    // store.accepting 仍是未录制状态（review.reply 已于 2026-12-04 录制并启用）
    const blocked = await inject(app, {
      method: 'POST',
      url: '/api/writes/store.accepting',
      payload: { storeId: 'nanshan', accepting: false },
    })
    expect(blocked.statusCode).toBe(501)
    expect(blocked.json<{ error: { code: string } }>().error.code).toBe('NOT_SUPPORTED')

    const writes = await inject(app, { url: '/api/writes' })
    expect(writes.json<{ items: unknown[] }>().items).toHaveLength(0)

    const settings = await inject(app, {
      method: 'PUT',
      url: '/api/settings/stores',
      payload: { businessHours: '08:30 – 19:00' },
    })
    expect(settings.statusCode).toBe(200)
  })

  it('已录制但会话过期：上游 409 NEEDS_REAUTH，本地设置仍 200', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dental-ops-endpoints-'))
    const file = path.join(dir, 'write-endpoints.json')
    writeFileSync(
      file,
      JSON.stringify({
        'review.reply': { enabled: true, method: 'POST', path: '/api/fake/reply', body: { reviewId: '{{reviewId}}', text: '{{text}}' } },
      }),
    )
    process.env.WRITE_ENDPOINTS_FILE = file

    try {
      const { app, ctx } = await makeApp({ dataSource: 'merchant-web' })
      ctx.session.login({ name: '美团经营宝', storeCount: 0 })

      const caps = await inject(app, { url: '/api/writes/capabilities' })
      expect(caps.json<WriteCapabilitiesResponse>().recordedUpstream).toBe(1)

      ctx.session.markExpired()

      const reply = await inject(app, {
        method: 'POST',
        url: '/api/writes/review.reply',
        payload: { reviewId: 'r1', text: '会话过期不应该提交' },
      })
      expect(reply.statusCode).toBe(409)
      expect(reply.json<{ error: { code: string } }>().error.code).toBe('NEEDS_REAUTH')

      const settings = await inject(app, {
        method: 'PUT',
        url: '/api/settings/stores',
        payload: { cutOffMinutes: 30 },
      })
      expect(settings.statusCode).toBe(200)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('真实记录不可撤销：撤销接口返回 IRREVERSIBLE', async () => {
    const { app, ctx } = await makeApp({ dataSource: 'merchant-web' })
    ctx.session.login({ name: '美团经营宝', storeCount: 0 })
    // 直接写一条真实来源的审计（模拟「已提交成功」的历史记录）
    ctx.db.insertMutation({
      id: 'real-1',
      at: new Date().toISOString(),
      op: 'review.reply',
      module: 'reviews',
      label: '发布回复',
      summary: '回复「南山旗舰店」的 2 星评价',
      dataSource: 'merchant-web',
      kind: 'upstream',
      status: 'applied',
      reversible: false,
    })

    const res = await inject(app, { method: 'POST', url: '/api/writes/real-1/undo', payload: {} })
    expect(res.statusCode).toBe(409)
    expect(res.json<{ error: { code: string } }>().error.code).toBe('IRREVERSIBLE')

    const history = await inject(app, { url: '/api/writes' })
    const item = history.json<MutationsResponse>().items[0]!
    expect(item.reversible).toBe(false)
    expect(item.undoable).toBe(false)
  })
})

describe('报表导出', () => {
  it('CSV：200、text/csv、BOM、表头 + 5 行门店', async () => {
    const { app } = await makeApp()
    await login(app)

    const res = await inject(app, { url: '/api/reports/overview.csv?range=7d' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/csv')
    const text = res.body
    expect(text.charCodeAt(0)).toBe(0xfeff)
    const lines = text.replace(/^\uFEFF/, '').trim().split('\r\n')
    expect(lines[0]).toContain('门店')
    expect(lines[0]).toContain('核销额(元)')
    expect(lines).toHaveLength(6)
    expect(lines[1]).toContain('南山旗舰店')
  })

  it('按门店筛选只有 1 行数据', async () => {
    const { app } = await makeApp()
    await login(app)

    const res = await inject(app, { url: '/api/reports/overview.csv?range=7d&storeId=futian' })
    expect(res.statusCode).toBe(200)
    const lines = res.body.replace(/^\uFEFF/, '').trim().split('\r\n')
    expect(lines).toHaveLength(2)
    expect(lines[1]).toContain('福田中心店')
  })
})

describe('mock 同步与调试重置', () => {
  it('同步后业务修改仍在（重放日志），撤销依旧可用', async () => {
    const { app } = await makeApp()
    await login(app)

    const reply = await inject(app, {
      method: 'POST',
      url: '/api/writes/review.reply',
      payload: { reviewId: 'r1', text: '同步之后这条回复不能丢' },
    })
    const record = reply.json<WriteResponse>().records[0]!

    await pollSync(app)

    const pending = await inject(app, { url: '/api/reviews?status=pending' })
    expect(pending.json<{ items: unknown[] }>().items).toHaveLength(2)

    const history = await inject(app, { url: '/api/writes' })
    expect(history.json<MutationsResponse>().items.find((item) => item.id === record.id)?.undoable).toBe(true)

    const undo = await inject(app, { method: 'POST', url: `/api/writes/${record.id}/undo`, payload: {} })
    expect(undo.statusCode).toBe(200)
    expect((await inject(app, { url: '/api/reviews?status=pending' })).json<{ items: unknown[] }>().items).toHaveLength(3)
  })

  it('撤销后再同步仍是撤销状态（只重放 applied）', async () => {
    const { app } = await makeApp()
    await login(app)

    const reply = await inject(app, {
      method: 'POST',
      url: '/api/writes/review.reply',
      payload: { reviewId: 'r1', text: '撤销之后不该被同步带回来' },
    })
    const record = reply.json<WriteResponse>().records[0]!
    await inject(app, { method: 'POST', url: `/api/writes/${record.id}/undo`, payload: {} })

    await pollSync(app)
    expect((await inject(app, { url: '/api/reviews?status=pending' })).json<{ items: unknown[] }>().items).toHaveLength(3)
  })

  it('_debug/reset 只有 mock 可用，重置后回到种子与空审计', async () => {
    const { app } = await makeApp()
    await login(app)

    await inject(app, {
      method: 'POST',
      url: '/api/writes/review.reply',
      payload: { reviewId: 'r1', text: '重置前的一条回复' },
    })
    await inject(app, {
      method: 'PUT',
      url: '/api/settings/stores',
      payload: { businessHours: '07:00 – 18:00' },
    })

    const reset = await inject(app, { method: 'POST', url: '/api/auth/_debug/reset', payload: {} })
    expect(reset.statusCode).toBe(200)
    expect((await inject(app, { url: '/api/reviews?status=pending' })).json<{ items: unknown[] }>().items).toHaveLength(3)
    expect((await inject(app, { url: '/api/writes' })).json<{ items: unknown[] }>().items).toHaveLength(0)
    expect((await inject(app, { url: '/api/settings' })).json<{ stores: { businessHours: string } }>().stores.businessHours).toBe(
      '09:00 – 20:00',
    )

    const merchant = await makeApp({ dataSource: 'merchant-web' })
    merchant.ctx.session.login({ name: '美团经营宝', storeCount: 0 })
    const blocked = await inject(merchant.app, { method: 'POST', url: '/api/auth/_debug/reset', payload: {} })
    expect(blocked.statusCode).toBe(501)
  })

  it('老库自动迁移：同一 dataDir 二次 createApp 正常，且能写审计', async () => {
    const first = await makeApp()
    await login(first.app)
    await inject(first.app, {
      method: 'POST',
      url: '/api/writes/review.reply',
      payload: { reviewId: 'r1', text: '迁移前的回复' },
    })
    await first.app.close()

    const second = await reopenApp(first.dataDir)
    const history = await inject(second.app, { url: '/api/writes' })
    expect(history.statusCode).toBe(200)
    expect(history.json<MutationsResponse>().items.length).toBeGreaterThan(0)
  })
})
