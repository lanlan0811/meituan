// 设计还原度检查：把画布原型（.dsh-canvas/pages/*.html）和 React 页面在同一视口下渲染，
// 按「相同的可见文字」对齐比较元素位置，报出偏移超过阈值的元素。
// 原型是设计真源，但只在本地有（.dsh-canvas 不入库），没有原型时直接跳过。
// 用法：pnpm verify:design [overview stores ...]
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { apiFetch, ensureApi, ensurePreview, findBrowser } from './lib/runtime.mjs'

const PORT = 4173
const APP = process.env.APP_URL ?? `http://localhost:${PORT}/#/`
const PAGES = ['overview', 'stores', 'reviews', 'products']
const targets = process.argv.slice(2).length ? process.argv.slice(2) : PAGES
const THRESHOLD = Number(process.env.DIFF_THRESHOLD ?? 2)
const protoDir = '.dsh-canvas/pages'

if (!existsSync(protoDir)) {
  console.log(`没有找到 ${protoDir}（画布原型不入库），跳过设计还原度检查。`)
  process.exit(0)
}

const executablePath = findBrowser()
const api = await ensureApi(8787)
const preview = await ensurePreview(PORT)

// 设计比对需要「已登录 + 最新数据」：mock 数据源下自动走一遍登录 + 同步
const API_BASE = process.env.API_URL ?? 'http://127.0.0.1:8787'
const post = (path, body = {}) =>
  apiFetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

try {
  const health = await apiFetch(`${API_BASE}/api/health`).then((r) => r.json())
  const session = await apiFetch(`${API_BASE}/api/auth/session`).then((r) => r.json())
  if (!session.loggedIn) {
    if (health.dataSource === 'mock') {
      const qr = await (await post('/api/auth/qr')).json()
      await post(`/api/auth/qr/${qr.challengeId}/confirm`)
      await apiFetch(`${API_BASE}/api/auth/qr/${qr.challengeId}`)
    } else {
      console.log('⚠️ 经营宝真实数据源未登录，跳过设计比对（先在界面里登录一次）')
      preview.stop()
      api.stop()
      process.exit(0)
    }
  }
  const run = await (await post('/api/sync')).json()
  for (let i = 0; i < 60; i += 1) {
    const current = await apiFetch(`${API_BASE}/api/sync/${run.runId}`).then((r) => r.json())
    if (current.status !== 'running') break
    await delay(300)
  }
} catch (error) {
  console.log('⚠️ 无法连接 API，设计比对可能因未登录而失败：', error instanceof Error ? error.message : error)
}

// 收集「叶子文本」元素的位置：自身直接带文字，且没有带文字的子元素
const collect = () => {
  const norm = (s) => s.replace(/\s+/g, ' ').trim()
  const skip = new Set(['SCRIPT', 'STYLE', 'SVG', 'PATH', 'RECT', 'LINE', 'CIRCLE', 'TEXT', 'G'])
  const out = []
  for (const el of document.querySelectorAll('body *')) {
    if (skip.has(el.tagName)) continue
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('')
    if (!norm(own)) continue
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) continue
    out.push({
      text: norm(own),
      x: Math.round(r.x * 10) / 10,
      y: Math.round(r.y * 10) / 10,
      w: Math.round(r.width * 10) / 10,
      h: Math.round(r.height * 10) / 10,
    })
  }
  return out
}

const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  defaultViewport: { width: 1440, height: 900 },
  args: ['--allow-file-access-from-files', '--hide-scrollbars', '--force-device-scale-factor=1'],
})
const appPage = await browser.newPage()
const protoPage = await browser.newPage()

const errors = []
appPage.on('pageerror', (e) => errors.push(String(e)))
appPage.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text())
})

const group = (list) => {
  const map = new Map()
  for (const item of list) map.set(item.text, [...(map.get(item.text) ?? []), item])
  return map
}

let total = 0
const lines = []
for (const page of targets) {
  const file = `${protoDir}/${page}.html`
  if (!existsSync(file)) {
    lines.push(`## ${page}: 缺少原型，跳过`)
    continue
  }
  await protoPage.goto(pathToFileURL(file).href, { waitUntil: 'networkidle0' })
  const proto = await protoPage.evaluate(collect)

  await appPage.goto(APP + page, { waitUntil: 'networkidle0' })
  await appPage.evaluate(() => {
    window.scrollTo(0, 0)
    document.querySelector('.ms-main')?.scrollTo(0, 0)
  })
  await delay(250)
  const app = await appPage.evaluate(collect)

  const pm = group(proto)
  const am = group(app)
  const diffs = []
  for (const [text, pItems] of pm) {
    const aItems = am.get(text)
    if (!aItems || pItems.length !== 1 || aItems.length !== 1) continue
    const p = pItems[0]
    const a = aItems[0]
    const dx = Math.round((a.x - p.x) * 10) / 10
    const dy = Math.round((a.y - p.y) * 10) / 10
    const dw = Math.round((a.w - p.w) * 10) / 10
    // 只把「位置」当成还原度信号：宽度会被动态内容（日期、更新时间戳）拉长，属正常
    if (Math.abs(dx) > THRESHOLD || Math.abs(dy) > THRESHOLD) {
      diffs.push({ text, dx, dy, dw, p, a })
    }
  }
  diffs.sort((x, y) => Math.abs(y.dy) - Math.abs(x.dy) || Math.abs(y.dx) - Math.abs(x.dx))
  total += diffs.length

  lines.push(`## ${page}  原型元素 ${proto.length} / 应用 ${app.length} / 偏移超阈值 ${diffs.length}`)
  for (const d of diffs.slice(0, 20)) {
    lines.push(
      `  Δy=${String(d.dy).padStart(6)} Δx=${String(d.dx).padStart(6)} Δw=${String(d.dw).padStart(6)}  「${d.text.slice(0, 22)}」 proto(${d.p.x},${d.p.y}) app(${d.a.x},${d.a.y})`,
    )
  }
  const missing = [...pm.keys()].filter((t) => !am.has(t) && t.length > 1)
  if (missing.length) {
    lines.push(`  仅原型有（可能漏了元素）：${missing.slice(0, 12).map((t) => `「${t.slice(0, 16)}」`).join(' ')}`)
  }
  lines.push('')
}

lines.push(`## 控制台错误\n${errors.length ? errors.slice(0, 10).join('\n') : '（无）'}`)
console.log(lines.join('\n'))
console.log(`\n合计偏移超阈值元素：${total}`)

await browser.close()
preview.stop()
api.stop()
process.exit(total === 0 ? 0 : 1)
