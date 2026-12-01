import { describe, expect, it } from 'vitest'
import { describeShape, schemaHash, sha256, stableShape, truncateJson } from './schema'

describe('schema 指纹', () => {
  it('同结构不同值 → hash 相同', () => {
    const a = { code: 0, data: { list: [{ id: 1, name: 'A' }], total: 10 } }
    const b = { code: 0, data: { list: [{ id: 2, name: 'B' }], total: 99 } }
    expect(schemaHash(a)).toBe(schemaHash(b))
  })

  it('字段增删 / 改名 → hash 变化', () => {
    const base = { code: 0, data: { id: 1, name: 'A' } }
    const renamed = { code: 0, data: { id: 1, title: 'A' } }
    const added = { code: 0, data: { id: 1, name: 'A', total: 1 } }
    expect(schemaHash(base)).not.toBe(schemaHash(renamed))
    expect(schemaHash(base)).not.toBe(schemaHash(added))
  })

  it('键顺序不影响 hash', () => {
    expect(schemaHash({ a: 1, b: 2 })).toBe(schemaHash({ b: 2, a: 1 }))
  })

  it('depth 截断后深层次变化被忽略（避免噪声）', () => {
    const shallow = { a: { b: { c: 1 } } }
    const deeper = { a: { b: { c: 1, extra: 2 } } }
    expect(schemaHash(shallow, 1)).toBe(schemaHash(deeper, 1))
  })

  it('数组元素变化不影响指纹（列表空/非空不算接口改版）', () => {
    expect(stableShape([{ id: 1 }, { id: 2, extra: true }])).toBe('[]')
    expect(schemaHash({ list: [] })).toBe(schemaHash({ list: [{ id: 1, title: 'x' }] }))
  })
})

describe('probe 辅助', () => {
  it('describeShape 输出嵌套结构而不是值', () => {
    const shape = describeShape({ code: 0, data: { list: [{ id: 1, price: 9.9 }] } })
    expect(shape).toEqual({
      code: 'number',
      data: { list: [{ id: 'number', price: 'number' }] },
    })
  })

  it('truncateJson 超长会截断', () => {
    const long = JSON.stringify({ rows: Array.from({ length: 200 }, (_, i) => i) })
    const cut = truncateJson(JSON.parse(long), 100)
    expect(cut.length).toBeLessThanOrEqual(101)
    expect(cut.endsWith('…')).toBe(true)
  })

  it('sha256 稳定', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})
