import { describe, expect, it } from 'vitest'
import type { ReviewItem } from '../../../shared/domain'
import { buildStoreReviewMeta, distFromRankRecords } from './review-meta'

const RECORDS = [
  {
    shopIdStr: '1',
    score5: 10,
    score4Point5: 1,
    score4: 2,
    score3: 1,
    score2: 1,
    score1: 0,
  },
]

const ITEMS: ReviewItem[] = [
  {
    id: 'r1',
    rating: 1,
    store: '测试店',
    storeId: '1',
    project: '洁牙',
    time: '12-01 10:00',
    body: '差',
    reply: { who: '商家', text: '抱歉' },
  },
  {
    id: 'r2',
    rating: 5,
    store: '测试店',
    storeId: '1',
    project: '洁牙',
    time: '12-01 11:00',
    body: '好',
  },
]

describe('门店评价排行', () => {
  it('4.5/3.5 等半星按原口径并入 5/4/3/2/1', () => {
    const dist = distFromRankRecords(RECORDS)
    expect(dist).toEqual([
      { star: 5, count: 11 },
      { star: 4, count: 2 },
      { star: 3, count: 1 },
      { star: 2, count: 1 },
      { star: 1, count: 0 },
    ])
  })

  it('有排行时用排行算分布/总数/均分/差评，回复数用列表', () => {
    const meta = buildStoreReviewMeta(RECORDS, ITEMS)
    expect(meta.summary.total).toBe(15)
    expect(meta.summary.score).toBe(4.53)
    expect(meta.summary.bad).toBe(1)
    expect(meta.summary.replied).toBe(1)
    expect(meta.summary.replyRate).toBe(7)
    expect(meta.dist.reduce((sum, item) => sum + item.count, 0)).toBe(15)
  })

  it('排行缺失时退回评价列表，列表与汇总一致', () => {
    const meta = buildStoreReviewMeta([], ITEMS)
    expect(meta.summary.total).toBe(2)
    expect(meta.summary.score).toBe(3)
    expect(meta.summary.bad).toBe(1)
    expect(meta.summary.replied).toBe(1)
    expect(meta.summary.replyRate).toBe(50)
    expect(meta.dist.reduce((sum, item) => sum + item.count, 0)).toBe(2)
  })
})
