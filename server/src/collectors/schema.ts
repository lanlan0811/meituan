import { createHash } from 'node:crypto'

/** 稳定的 sha256（用于 raw_payload 去重/审计） */
export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/**
 * 结构指纹：只看「键的集合与嵌套层级」，不看具体值。
 * 接口改版（字段增删/改名）会让 hash 变化，用来在同步时报「接口可能改版」。
 */
export function schemaHash(value: unknown, depth = 3): string {
  return sha256(stableShape(value, depth))
}

export function stableShape(value: unknown, depth = 3): string {
  if (depth < 0) return '…'
  if (value === null) return 'null'
  if (Array.isArray(value)) {
    // 数组只看第一个对象的形状（同一接口的元素结构通常一致）
    return `[${value.length ? stableShape(value[0], depth - 1) : ''}]`
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
    return `{${entries.map(([key, item]) => `${key}:${stableShape(item, depth - 1)}`).join(',')}}`
  }
  return typeof value
}

/** 给 probe/排障用的可读结构摘要：嵌套键名 + 数组长度 + 标量类型 */
export function describeShape(value: unknown, depth = 3, maxArrayPreview = 2): unknown {
  if (value === null) return 'null'
  if (Array.isArray(value)) {
    // 数组本身不算一层结构，元素沿用当前 depth
    return value.slice(0, maxArrayPreview).map((item) => describeShape(item, depth, maxArrayPreview))
  }
  if (typeof value === 'object') {
    if (depth <= 0) return '{…}'
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        describeShape(item, depth - 1, maxArrayPreview),
      ]),
    )
  }
  return typeof value
}

/** 截断大响应，避免把整页数据写进 probe 文件 */
export function truncateJson(value: unknown, maxLength = 4000): string {
  const text = JSON.stringify(value)
  if (!text) return ''
  return text.length <= maxLength ? text : `${text.slice(0, maxLength)}…`
}
