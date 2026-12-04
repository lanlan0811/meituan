import { describe, expect, it } from 'vitest'
import type { ReviewItem, StoreRow } from '../../shared/domain'
import { buildStoreKpis, placeholderKpis, summarizeReviewItems } from './store-scope'

const ROW: StoreRow = {
  id: 'nanshan',
  name: '南山旗舰店',
  district: '南山 · 海岸城',
  storeNo: '88421093',
  rating: 4.81,
  revenue: 68420,
  exposure: 58420,
  ctr: 6.8,
  visits: 192,
  mom: 9.4,
  redeemedCount: 180,
  pendingCount: 22,
  refundedCount: 3,
  authExpiresAt: '12/19',
  authExpiringSoon: false,
  accepting: true,
}

describe('单店 KPI', () => {
  it('只从门店行推导，4 张卡口径正确', () => {
    const kpis = buildStoreKpis(ROW, '近 7 天')
    expect(kpis.map((item) => item.label)).toEqual(['核销额', '到店核销', '曝光人数', '门店评分'])
    expect(kpis[0]?.value).toBe('¥68,420')
    expect(kpis[0]?.note).toContain('近 7 天')
    expect(kpis[0]?.note).toContain('已核销 180 张')
    expect(kpis[1]?.value).toBe('180')
    expect(kpis[1]?.unit).toBe('张')
    expect(kpis[1]?.note).toContain('待使用 22 张')
    expect(kpis[2]?.value).toBe('5.8万')
    expect(kpis[2]?.note).toContain('访问 192 人')
    expect(kpis[3]?.value).toBe('4.81')
  })

  it('缺券数时显示 —，不编 0', () => {
    const kpis = buildStoreKpis({ ...ROW, redeemedCount: undefined, pendingCount: undefined }, '今日')
    expect(kpis[1]?.value).toBe('—')
    expect(kpis[1]?.note).toContain('待使用 — 张')
  })

  it('无门店维度数据时给占位卡', () => {
    const kpis = placeholderKpis('该时间范围暂无门店维度数据')
    expect(kpis).toHaveLength(4)
    expect(kpis.every((item) => item.value === '—')).toBe(true)
    expect(kpis[0]?.note).toBe('该时间范围暂无门店维度数据')
  })
})

describe('评价列表兜底汇总', () => {
  const items: ReviewItem[] = [
    {
      id: 'a',
      rating: 5,
      store: '测试店',
      storeId: 'test',
      project: '洁牙',
      time: '12-01 10:00',
      body: '好',
      reply: { who: '商家', text: '谢谢' },
    },
    {
      id: 'b',
      rating: 2,
      store: '测试店',
      storeId: 'test',
      project: '洁牙',
      time: '12-01 11:00',
      body: '等了很久',
    },
  ]

  it('分数/总数/差评/回复率都从列表算', () => {
    const meta = summarizeReviewItems(items)
    expect(meta.summary).toEqual({
      score: 3.5,
      total: 2,
      bad: 1,
      replied: 1,
      replyRate: 50,
    })
    expect(meta.dist).toEqual([
      { star: 5, count: 1 },
      { star: 4, count: 0 },
      { star: 3, count: 0 },
      { star: 2, count: 1 },
      { star: 1, count: 0 },
    ])
    expect(meta.reasons).toEqual([])
  })

  it('空列表不出现除零', () => {
    expect(summarizeReviewItems([]).summary).toEqual({
      score: 0,
      total: 0,
      bad: 0,
      replied: 0,
      replyRate: 0,
    })
  })
})
