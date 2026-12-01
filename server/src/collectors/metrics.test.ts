import { describe, expect, it } from 'vitest'
import { parseCnNumber } from './merchant-metrics'
import { buildTrend } from './trend'

describe('经营宝指标解析', () => {
  it('中文数量单位', () => {
    expect(parseCnNumber('1.1万')).toBe(11000)
    expect(parseCnNumber('1.6万次')).toBe(16000)
    expect(parseCnNumber('411人')).toBe(411)
    expect(parseCnNumber('1,412次')).toBe(1412)
    expect(parseCnNumber('3.80%')).toBe(3.8)
    expect(parseCnNumber('4,241')).toBe(4241)
    expect(parseCnNumber('--')).toBe(0)
    expect(parseCnNumber(undefined)).toBe(0)
    expect(parseCnNumber(28)).toBe(28)
  })
})

describe('趋势补齐', () => {
  it('缺失日期补 0 并标出周末', () => {
    const end = new Date('2026-11-30T10:00:00')
    const series = buildTrend(
      [
        { date: '2026-11-29', value: 5 },
        { date: '2026-11-30', value: 7 },
      ],
      3,
      end,
    )
    expect(series.points).toHaveLength(3)
    expect(series.points.map((p) => p.value)).toEqual([0, 5, 7])
    // 2026-11-28 是周六，11-29 是周日
    expect(series.weekendDates).toEqual(['2026-11-28', '2026-11-29'])
  })

  it('全部缺失也返回完整天数', () => {
    const series = buildTrend([], 5, new Date('2026-11-30T10:00:00'))
    expect(series.points).toHaveLength(5)
    expect(series.points.every((p) => p.value === 0)).toBe(true)
  })
})
