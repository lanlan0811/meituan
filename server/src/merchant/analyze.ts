import fs from 'node:fs'
import path from 'node:path'
import {
  groupProbeRecords,
  renderProbeMarkdown,
  suggestModules,
  type ProbeRecordLike,
} from './probe-analysis'

/** 读取 probe 导出的 JSON，生成 docs/probe/analysis-<时间戳>.md */
function pickProbeFile(arg?: string): string {
  if (arg) return path.resolve(arg)
  const dir = path.join(process.cwd(), 'docs', 'probe')
  if (!fs.existsSync(dir)) {
    console.error('没找到 docs/probe/：先跑 pnpm probe:merchant 抓一次接口')
    process.exit(1)
  }
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith('merchant-') && name.endsWith('.json'))
    .map((name) => ({ name, mtime: fs.statSync(path.join(dir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  if (!files.length) {
    console.error('docs/probe/ 里还没有 probe 结果，先跑 pnpm probe:merchant')
    process.exit(1)
  }
  return path.join(dir, files[0]!.name)
}

const file = pickProbeFile(process.argv[2])
const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
  collectedAt?: string
  total?: number
  records: ProbeRecordLike[]
}

const endpoints = groupProbeRecords(parsed.records ?? [])
const grouped = suggestModules(endpoints)
const markdown = renderProbeMarkdown(endpoints, {
  collectedAt: parsed.collectedAt,
  total: parsed.records?.length ?? 0,
})

const outFile = path.join(
  path.dirname(file),
  `analysis-${new Date().toISOString().replace(/[:.]/g, '-')}.md`,
)
fs.writeFileSync(outFile, markdown)

console.log(`读取：${file}`)
console.log(`去重后接口 ${endpoints.length} 个，记录 ${parsed.records?.length ?? 0} 条`)
for (const [module, items] of Object.entries(grouped)) {
  console.log(`  ${module}: ${items.length} 个候选`)
}
console.log(`已生成：${outFile}`)
