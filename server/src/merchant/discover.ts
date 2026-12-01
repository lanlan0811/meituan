/**
 * 登录态存在时的自动探测：用同一份 Chromium profile 打开经营宝，
 * 自动点开左侧/顶部菜单里的业务模块，把每个页面发出的 JSON 响应记下来。
 *
 * 前提：先用 pnpm probe:merchant 手动登录过一次（profile 里已有会话）。
 * 用法：
 *   pnpm discover:merchant            # 有头，能看到自动点击过程
 *   DISCOVER_HEADFUL=0 pnpm discover:merchant
 * 产出：docs/probe/discover-<时间戳>.json（含 nav 候选、访问过的页面、接口记录）
 */
import fs from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../config'
import { describeShape, schemaHash, truncateJson } from '../collectors/schema'
import { MerchantBrowser } from './browser'
import { redactText, redactUrl } from './redact'

const KEYWORDS = [
  '交易分析',
  '经营分析',
  '数据中心',
  '评价',
  '评论',
  '商品',
  '团购',
  '套餐',
  '预约',
  '预订',
  '门店',
  '店铺',
  '概览',
  '首页',
  '推广',
  '客流',
]

interface Recorded {
  at: string
  page: string
  method: string
  status: number
  url: string
  schema: unknown
  schemaHash: string
  sample: string
}

async function main(): Promise<void> {
  const config = loadConfig()
  const headful = process.env.DISCOVER_HEADFUL !== '0'
  const browser = new MerchantBrowser({
    userDataDir: path.join(config.dataDir, 'merchant'),
    headless: !headful,
    channel: config.merchantChannel,
    storageStatePath: path.join(config.dataDir, 'merchant', 'accounts', 'default.json'),
  })
  const context = await browser.ensure()
  const page = await browser.page()
  const records: Recorded[] = []
  let currentPage = 'home'

  context.on('response', (response) => {
    void (async () => {
      try {
        const url = response.url()
        if (!/dianping\.com|meituan\.com/.test(url)) return
        const type = response.headers()['content-type'] ?? ''
        if (!/json/.test(type)) return
        const body = await response.json()
        records.push({
          at: new Date().toISOString(),
          page: currentPage,
          method: response.request().method(),
          status: response.status(),
          url: redactUrl(url),
          schema: describeShape(body),
          schemaHash: schemaHash(body),
          sample: redactText(truncateJson(body)) ?? '',
        })
      } catch {
        /* 非 JSON / 已关闭的响应，忽略 */
      }
    })()
  })

  await page.goto(config.loginUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 })
  await page.waitForTimeout(4000)

  const state = await page.evaluate(() => ({
    url: location.href,
    title: document.title,
    bodyText: document.body?.innerText?.slice(0, 1500) ?? '',
  }))
  const needsLogin = /login|passport|signin/i.test(state.url)
  console.log(`打开：${state.url}`)
  console.log(`标题：${state.title}`)
  if (needsLogin) {
    console.log('⚠️ 需要登录：profile 里的会话已经失效，先跑 pnpm probe:merchant 登录一次')
  }

  const nav = await page.evaluate((keywords: string[]) => {
    const out: Array<{ text: string; tag: string; href?: string }> = []
    const seen = new Set<string>()
    const selector = 'a, button, [role="menuitem"], [role="tab"], li, span, div'
    for (const el of document.querySelectorAll(selector)) {
      const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (!text || text.length > 12) continue
      if (!keywords.some((keyword) => text.includes(keyword))) continue
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      const href = el instanceof HTMLAnchorElement ? el.getAttribute('href') ?? undefined : undefined
      const key = `${text}|${href ?? ''}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ text, tag: el.tagName.toLowerCase(), href })
    }
    return out.slice(0, 60)
  }, KEYWORDS)

  console.log(`导航候选 ${nav.length} 个：`)
  for (const item of nav.slice(0, 20)) console.log(`  - ${item.text}${item.href ? ` (${item.href})` : ''}`)

  const visited: Array<{ text: string; url: string; title: string }> = []
  const tried = new Set<string>()
  for (const item of nav) {
    if (tried.has(item.text)) continue
    tried.add(item.text)
    currentPage = item.text
    try {
      const locator = page.getByText(item.text, { exact: true }).first()
      if ((await locator.count()) === 0) continue
      await locator.click({ timeout: 4000 })
      await page.waitForTimeout(2500)
      const info = await page.evaluate(() => ({ url: location.href, title: document.title }))
      visited.push({ text: item.text, ...info })
      console.log(`  ✓ 点了「${item.text}」→ ${info.title}`)
    } catch {
      // 点不动就跳过（可能是不可交互的标签）
    }
  }

  const outDir = path.join(process.cwd(), 'docs', 'probe')
  fs.mkdirSync(outDir, { recursive: true })
  const file = path.join(outDir, `discover-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        collectedAt: new Date().toISOString(),
        needsLogin,
        home: { url: state.url, title: state.title, bodyText: redactText(state.bodyText) },
        nav,
        visited,
        total: records.length,
        records,
      },
      null,
      1,
    ),
  )
  console.log(`\n记录 ${records.length} 个 JSON 响应，已写入：${file}`)
  await browser.close()
}

void main()
