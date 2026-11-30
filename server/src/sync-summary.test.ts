import { describe, expect, it } from 'vitest'
import { summarizeSyncWarnings } from './sync-summary'

describe('同步告警汇总', () => {
  it('没有同步记录 → 不产生告警', () => {
    expect(summarizeSyncWarnings(null)).toEqual([])
  })

  it('失败模块的错误去重后转出，并带上结构改版 warnings', () => {
    const warnings = summarizeSyncWarnings({
      status: 'failed',
      modules: [
        { module: 'reviews', status: 'failed', error: 'reviews：等待响应超时' },
        { module: 'stores', status: 'failed', error: 'reviews：等待响应超时' },
        { module: 'products', status: 'done', warnings: ['products：接口结构可能改版'] },
      ],
    })
    expect(warnings).toEqual(['reviews：等待响应超时', 'products：接口结构可能改版'])
  })

  it('失败但没有任何模块信息时给兜底文案', () => {
    expect(summarizeSyncWarnings({ status: 'failed', modules: [] })).toEqual([
      '最近一次同步失败，请查看同步记录',
    ])
  })

  it('成功但带 warning 也会转出', () => {
    expect(
      summarizeSyncWarnings({
        status: 'done',
        modules: [{ module: 'stores', status: 'done', warnings: ['stores：接口结构可能改版'] }],
      }),
    ).toEqual(['stores：接口结构可能改版'])
  })
})
