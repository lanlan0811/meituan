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

  it('M0 之前全部标记未实现（同步时明确失败，不静默造假数据）', () => {
    expect(listCollectors().every((item) => item.implemented === false)).toBe(true)
  })

  it('未实现的采集器 collect() 抛出 NOT_SUPPORTED，并指向 probe 用法', async () => {
    const collector = getCollector('reviews')
    expect(collector).toBeDefined()
    await expect(collector!.collect({} as never)).rejects.toMatchObject({
      code: 'NOT_SUPPORTED',
      message: expect.stringContaining('probe:merchant'),
    })
  })
})
