import type { SyncModule } from '../sync'

export interface ProbeRecordLike {
  method: string
  status: number
  url: string
  schema?: unknown
  schemaHash?: string
  sample?: string
}

export interface ProbeEndpoint {
  /** host + path（去掉查询串） */
  key: string
  host: string
  path: string
  methods: string[]
  count: number
  schemaHashes: string[]
  sample?: string
}

/** 把 probe 记录按「host + path」聚合：同一接口不同查询参数/时间范围只算一条 */
export function groupProbeRecords(records: ProbeRecordLike[]): ProbeEndpoint[] {
  const map = new Map<string, ProbeEndpoint>()
  for (const record of records) {
    let host = ''
    let pathname = record.url
    try {
      const url = new URL(record.url)
      host = url.host
      pathname = url.pathname
    } catch {
      // 非法 URL 就按原样归组
    }
    const key = `${host}${pathname}`
    const existing = map.get(key)
    if (!existing) {
      map.set(key, {
        key,
        host,
        path: pathname,
        methods: [record.method],
        count: 1,
        schemaHashes: record.schemaHash ? [record.schemaHash] : [],
        sample: record.sample,
      })
      continue
    }
    existing.count += 1
    if (!existing.methods.includes(record.method)) existing.methods.push(record.method)
    if (record.schemaHash && !existing.schemaHashes.includes(record.schemaHash)) {
      existing.schemaHashes.push(record.schemaHash)
    }
    existing.sample ??= record.sample
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
}

/** 按路径关键词猜模块归属，方便 M0 后直接对照 7 个采集器 */
const MODULE_HINTS: Array<{ module: SyncModule; pattern: RegExp }> = [
  { module: 'reviews', pattern: /review|comment|evaluate|评价|pingjia/i },
  { module: 'products', pattern: /product|deal|goods|tuan|package|商品|团购/i },
  { module: 'prices', pattern: /price|sku|storeprice|价格/i },
  { module: 'schedule', pattern: /appoint|book|reserve|schedule|预约|排期/i },
  { module: 'stores', pattern: /store|shop|poi|merchant|门店|店铺/i },
  { module: 'trend', pattern: /trend|daily|series|趋势/i },
  { module: 'overview', pattern: /trade|order|stat|analysis|metric|kpi|交易|经营|数据/i },
]

export function suggestModules(endpoints: ProbeEndpoint[]): Record<SyncModule, ProbeEndpoint[]> {
  const out: Record<SyncModule, ProbeEndpoint[]> = {
    stores: [],
    overview: [],
    trend: [],
    schedule: [],
    reviews: [],
    products: [],
    prices: [],
  }
  for (const endpoint of endpoints) {
    const hit = MODULE_HINTS.find((item) => item.pattern.test(endpoint.path))
    if (hit) out[hit.module].push(endpoint)
  }
  return out
}

export function renderProbeMarkdown(
  endpoints: ProbeEndpoint[],
  meta: { collectedAt?: string; total: number },
): string {
  const lines: string[] = []
  lines.push('# 经营宝接口探测分析')
  lines.push('')
  lines.push(`- 采集时间：${meta.collectedAt ?? '未知'}`)
  lines.push(`- 原始记录：${meta.total} 条`)
  lines.push(`- 去重后接口：${endpoints.length} 个`)
  lines.push('')
  lines.push('## 接口清单')
  lines.push('')
  lines.push('| # | Host | Path | 方法 | 命中 | 结构指纹 |')
  lines.push('| --- | --- | --- | --- | --- | --- |')
  endpoints.forEach((endpoint, index) => {
    const hashes = endpoint.schemaHashes.map((hash) => hash.slice(0, 8)).join(', ')
    lines.push(
      `| ${index + 1} | ${endpoint.host || '-'} | ${endpoint.path} | ${endpoint.methods.join('/')} | ${endpoint.count} | ${hashes || '-'} |`,
    )
  })
  lines.push('')
  lines.push('## 按模块归类（猜的，M0 时人工确认）')
  lines.push('')
  for (const [module, items] of Object.entries(suggestModules(endpoints))) {
    lines.push(`### ${module}`)
    lines.push('')
    if (!items.length) {
      lines.push('- （没有匹配到候选接口，可能不在经营宝或关键词没覆盖）')
    } else {
      for (const item of items) {
        lines.push(`- \`${item.methods.join('/')} ${item.host}${item.path}\`（${item.count} 次）`)
      }
    }
    lines.push('')
  }
  lines.push('## 下一步')
  lines.push('')
  lines.push('1. 在 `docs/merchant-map.md` 里把每个模块的真实 URL、查询参数、响应结构填上；')
  lines.push('2. 按 `server/src/collectors/registry.ts` 的模块顺序补 `collect()`；')
  lines.push('3. 用 `captureJson(page, module, { urlPattern })` 接住响应，再写 normalize。')
  return `${lines.join('\n')}\n`
}
