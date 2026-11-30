import { describe, expect, it } from 'vitest'
import { groupProbeRecords, renderProbeMarkdown, suggestModules } from './probe-analysis'

const records = [
  {
    method: 'GET',
    status: 200,
    url: 'https://e.dianping.com/api/review/list?range=7d&page=1',
    schemaHash: 'aaaa1111',
    sample: '{"code":0}',
  },
  {
    method: 'GET',
    status: 200,
    url: 'https://e.dianping.com/api/review/list?range=30d&page=1',
    schemaHash: 'aaaa1111',
  },
  {
    method: 'POST',
    status: 200,
    url: 'https://e.dianping.com/api/review/list?range=30d&page=1',
    schemaHash: 'bbbb2222',
  },
  {
    method: 'GET',
    status: 200,
    url: 'https://e.dianping.com/api/store/list',
    schemaHash: 'cccc3333',
  },
  {
    method: 'GET',
    status: 200,
    url: 'https://e.dianping.com/api/trade/analysis?metric=gmv',
    schemaHash: 'dddd4444',
  },
]

describe('probe 分析', () => {
  it('按 host+path 聚合：查询参数不同的同一接口只算一条', () => {
    const endpoints = groupProbeRecords(records)
    expect(endpoints).toHaveLength(3)
    const review = endpoints.find((item) => item.path === '/api/review/list')
    expect(review?.count).toBe(3)
    expect(review?.methods.sort()).toEqual(['GET', 'POST'])
    expect(review?.schemaHashes).toHaveLength(2)
    expect(review?.sample).toBe('{"code":0}')
  })

  it('按关键词猜模块归属', () => {
    const grouped = suggestModules(groupProbeRecords(records))
    expect(grouped.reviews.map((item) => item.path)).toContain('/api/review/list')
    expect(grouped.stores.map((item) => item.path)).toContain('/api/store/list')
    expect(grouped.overview.map((item) => item.path)).toContain('/api/trade/analysis')
  })

  it('没有任何匹配时模块列表为空（不硬塞）', () => {
    const grouped = suggestModules([])
    expect(Object.values(grouped).every((items) => items.length === 0)).toBe(true)
  })

  it('markdown 包含摘要、接口表与模块小节', () => {
    const markdown = renderProbeMarkdown(groupProbeRecords(records), {
      collectedAt: '2026-12-01T00:00:00.000Z',
      total: records.length,
    })
    expect(markdown).toContain('去重后接口：3 个')
    expect(markdown).toContain('/api/review/list')
    expect(markdown).toContain('### reviews')
    expect(markdown).toContain('captureJson')
  })
})
