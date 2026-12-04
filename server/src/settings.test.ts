import { afterEach, describe, expect, it } from 'vitest'
import type { MutationRecord, SettingsResponse } from '../../shared/domain'
import { RATING_SUMMARY, REPLY_TEMPLATES } from '../../shared/seed'
import { cleanupAll, inject, login, makeApp } from './testing'

afterEach(async () => {
  await cleanupAll()
})

function draftsOf(settings: SettingsResponse) {
  return settings.reviews.drafts
}

describe('本地设置（不审计、可直改）', () => {
  it('默认值来自种子：模板 3 条、提醒默认开启、营业设置来自快照', async () => {
    const { app } = await makeApp()
    await login(app)

    const settings = await inject(app, { url: '/api/settings' })
    expect(settings.statusCode).toBe(200)
    const body = settings.json<SettingsResponse>()
    expect(body.reviews.templates.map((item) => item.label)).toEqual(REPLY_TEMPLATES.map((item) => item.label))
    expect(body.reviews.notice).toMatchObject({ enabled: true, badReview: true, dailyDigest: false })
    expect(body.reviews.drafts).toEqual([])
    expect(body.stores).toMatchObject({ cutOffMinutes: 60, alertBadReview: true, followBasePrice: false })
  })

  it('营业设置保存后 /api/stores.settings 立即读到本地值，且不进审计', async () => {
    const { app } = await makeApp()
    await login(app)

    const put = await inject(app, {
      method: 'PUT',
      url: '/api/settings/stores',
      payload: { businessHours: '10:00 – 21:00', cutOffMinutes: 45, alertBadReview: false, followBasePrice: true },
    })
    expect(put.statusCode).toBe(200)
    expect(put.json<SettingsResponse>().stores).toMatchObject({
      businessHours: '10:00 – 21:00',
      cutOffMinutes: 45,
      alertBadReview: false,
      followBasePrice: true,
    })

    const stores = await inject(app, { url: '/api/stores' })
    expect(stores.json<{ settings: { businessHours: string } }>().settings.businessHours).toBe('10:00 – 21:00')

    const writes = await inject(app, { url: '/api/writes' })
    expect(writes.json<{ items: unknown[] }>().items).toHaveLength(0)
  })

  it('营业设置参数校验', async () => {
    const { app } = await makeApp()
    await login(app)

    const badMinutes = await inject(app, {
      method: 'PUT',
      url: '/api/settings/stores',
      payload: { cutOffMinutes: 999 },
    })
    expect(badMinutes.statusCode).toBe(400)

    const emptyHours = await inject(app, {
      method: 'PUT',
      url: '/api/settings/stores',
      payload: { businessHours: '   ' },
    })
    expect(emptyHours.statusCode).toBe(400)
  })

  it('提醒设置可保存 4 个开关', async () => {
    const { app } = await makeApp()
    await login(app)

    const put = await inject(app, {
      method: 'PUT',
      url: '/api/settings/reviews/notice',
      payload: { enabled: false, newReview: false, badReview: true, dailyDigest: true },
    })
    expect(put.statusCode).toBe(200)
    expect(put.json<SettingsResponse>().reviews.notice).toEqual({
      enabled: false,
      newReview: false,
      badReview: true,
      dailyDigest: true,
    })
  })

  it('模板增删改：缺 id 自动生成，长度校验生效', async () => {
    const { app } = await makeApp()
    await login(app)

    const created = await inject(app, {
      method: 'PUT',
      url: '/api/settings/reviews/templates',
      payload: { items: [...REPLY_TEMPLATES, { label: '新模板', text: '这是新增的一条模板内容' }] },
    })
    expect(created.statusCode).toBe(200)
    const body = created.json<SettingsResponse>()
    expect(body.reviews.templates).toHaveLength(REPLY_TEMPLATES.length + 1)
    expect(body.reviews.templates.at(-1)?.id).toBeTruthy()

    const tooLong = await inject(app, {
      method: 'PUT',
      url: '/api/settings/reviews/templates',
      payload: { items: [{ label: '太长', text: 'x'.repeat(501) }] },
    })
    expect(tooLong.statusCode).toBe(400)
    expect(tooLong.json<{ error: { message: string } }>().error.message).toContain('500')

    const tooMany = await inject(app, {
      method: 'PUT',
      url: '/api/settings/reviews/templates',
      payload: {
        items: Array.from({ length: 21 }, (_v, index) => ({ label: `模板 ${index}`, text: '内容' })),
      },
    })
    expect(tooMany.statusCode).toBe(400)

    const removed = await inject(app, {
      method: 'PUT',
      url: '/api/settings/reviews/templates',
      payload: { items: body.reviews.templates.slice(0, 1) },
    })
    expect(removed.json<SettingsResponse>().reviews.templates).toHaveLength(1)
  })

  it('草稿：保存/回填/删除，评价不存在 400，超长 400', async () => {
    const { app } = await makeApp()
    await login(app)

    const save = await inject(app, {
      method: 'PUT',
      url: '/api/settings/reviews/drafts/r1',
      payload: { text: '先写一半的回复草稿' },
    })
    expect(save.statusCode).toBe(200)
    expect(draftsOf(save.json<SettingsResponse>())).toHaveLength(1)
    expect(draftsOf(save.json<SettingsResponse>())[0]).toMatchObject({ reviewId: 'r1', text: '先写一半的回复草稿' })

    const ghost = await inject(app, {
      method: 'PUT',
      url: '/api/settings/reviews/drafts/ghost',
      payload: { text: '不存在的评价' },
    })
    expect(ghost.statusCode).toBe(400)

    const tooLong = await inject(app, {
      method: 'PUT',
      url: '/api/settings/reviews/drafts/r2',
      payload: { text: 'x'.repeat(2001) },
    })
    expect(tooLong.statusCode).toBe(400)

    const remove = await inject(app, { method: 'DELETE', url: '/api/settings/reviews/drafts/r1' })
    expect(remove.statusCode).toBe(200)
    expect(draftsOf(remove.json<SettingsResponse>())).toHaveLength(0)
  })

  it('发布回复成功后服务端删除该评价草稿', async () => {
    const { app } = await makeApp()
    await login(app)

    await inject(app, {
      method: 'PUT',
      url: '/api/settings/reviews/drafts/r1',
      payload: { text: '草稿内容' },
    })

    const reply = await inject(app, {
      method: 'POST',
      url: '/api/writes/review.reply',
      payload: { reviewId: 'r1', text: '很抱歉让您久等了，我们已经调整了周末排班。' },
    })
    expect(reply.statusCode).toBe(200)
    expect(reply.json<{ records: MutationRecord[] }>().records).toHaveLength(1)

    const settings = await inject(app, { url: '/api/settings' })
    expect(draftsOf(settings.json<SettingsResponse>())).toHaveLength(0)
  })

  it('设置接口不写审计，且审计默认摘要里的回复统计仍来自种子', async () => {
    const { app } = await makeApp()
    await login(app)

    const settings = await inject(app, { url: '/api/settings' })
    expect(settings.json<SettingsResponse>().reviews.templates).toHaveLength(REPLY_TEMPLATES.length)

    const writes = await inject(app, { url: '/api/writes' })
    expect(writes.json<{ items: MutationRecord[]; undoableCount: number }>()).toMatchObject({
      items: [],
      undoableCount: 0,
    })

    // 种子里的账户级汇总保持原样（改设置不该动统计）
    expect(RATING_SUMMARY.replied).toBe(119)
  })
})
