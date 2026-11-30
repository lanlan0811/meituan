/**
 * M0 探测工具：打开有头 Chromium，把经营宝相关的 JSON 响应记录下来，
 * 供后续写采集器时对着真实结构做映射。
 *
 * 用法：
 *   pnpm probe:merchant
 *   （浏览器打开后手动登录经营宝，把 5 个模块各点一遍，回到终端按 Ctrl+C 结束）
 * 产出：docs/probe/merchant-<时间戳>.json
 */
import fs from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../config'
import { describeShape, schemaHash, truncateJson } from '../collectors/schema'
import { MerchantBrowser } from './browser'
import { redactText, redactUrl } from './redact'

export interface ProbeRecord {
  at: string
  method: string
  status: number
  url: string
  schema: unknown
  schemaHash: string
  sample: string
  requestSample?: string
}

async function main(): Promise<void> {
  const config = loadConfig()
  const browser = new MerchantBrowser({
    userDataDir: path.join(config.dataDir, 'merchant'),
    headless: false,
    channel: config.merchantChannel,
  })
  const context = await browser.ensure()
  const page = await browser.page()
  const records: ProbeRecord[] = []
  let skipped = 0

  context.on('response', (response) => {
    void (async () => {
      try {
        const url = response.url()
        if (!/dianping\.com|meituan\.com/.test(url)) return
        const contentType = response.headers()['content-type'] ?? ''
        if (!/json|javascript/.test(contentType)) return
        const body = await response.json()
        records.push({
          at: new Date().toISOString(),
          method: response.request().method(),
          status: response.status(),
          url: redactUrl(url),
          schema: describeShape(body),
          schemaHash: schemaHash(body),
          sample: redactText(truncateJson(body)) ?? '',
          requestSample: redactText(response.request().postData()?.slice(0, 800)),
        })
        if (records.length % 10 === 0) console.log(`已记录 ${records.length} 个 JSON 响应…`)
      } catch {
        skipped += 1
      }
    })()
  })

  await page.goto(config.loginUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 })
  console.log('')
  console.log('浏览器已打开。请依次操作：')
  console.log('  1) 登录经营宝（扫码或账号密码）')
  console.log('  2) 打开：交易分析 / 评价管理 / 商品管理 / 预约管理 / 门店管理（有哪个点哪个）')
  console.log('  3) 每个页面切一次时间范围（今日 / 近 7 天 / 近 30 天）')
  console.log('完成后回到这里按 Ctrl+C，会把结果写到 docs/probe/。')
  console.log('')

  let saved = false
  const save = () => {
    if (saved) return
    saved = true
    const dir = path.join(process.cwd(), 'docs', 'probe')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, `merchant-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
    fs.writeFileSync(file, JSON.stringify({ collectedAt: new Date().toISOString(), total: records.length, skipped, records }, null, 1))
    console.log(`\n已导出 ${records.length} 个响应（解析失败 ${skipped} 个）到：${file}`)
    console.log('把这个文件交给后续采集器映射即可；里面已对 token/sig 类字段做了脱敏。')
  }

  process.on('SIGINT', () => {
    save()
    void browser.close().finally(() => process.exit(0))
  })
  process.on('SIGTERM', () => {
    save()
    void browser.close().finally(() => process.exit(0))
  })
  // 正常关窗也导出
  page.on('close', () => save())
}

void main()
