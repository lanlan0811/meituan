import { describe, expect, it } from 'vitest'
import { SYNC_MODULES } from '../sync'
import { getCollector, listCollectors } from './registry'

describe('采集器注册表', () => {
  it('每个同步模块都有采集器元数据', () => {
    const modules = listCollectors().map((item) => item.module)
    for (const module of SYNC_MODULES) {
      expect(modules).toContain(module)
    }
  })

  it('已实现的模块标记为 implemented，其余仍然是占位', () => {
    const byModule = new Map(listCollectors().map((item) => [item.module, item.implemented]))
    expect(byModule.get('stores')).toBe(true)
    expect(byModule.get('reviews')).toBe(true)
    expect(byModule.get('products')).toBe(true)
    expect(byModule.get('overview')).toBe(true)
    expect(byModule.get('trend')).toBe(true)
    const others = [...byModule.entries()].filter(
      ([module]) => !['reviews', 'stores', 'products', 'overview', 'trend'].includes(module),
    )
    expect(others.every(([, implemented]) => implemented === false)).toBe(true)
  })

  it('未实现的采集器 collect() 抛出 NOT_SUPPORTED，并指向 probe 用法', async () => {
    const collector = getCollector('prices')
    expect(collector).toBeDefined()
    await expect(collector!.collect({} as never)).rejects.toMatchObject({
      code: 'NOT_SUPPORTED',
      message: expect.stringContaining('probe:merchant'),
    })
  })
})
