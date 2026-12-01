/**
 * 实时抓包：连接已开启 9222 调试端口的 Edge，把你手点的每个页面请求记录下来。
 * 用法：node server/capture-live.mjs [分钟数]
 * 产出：docs/probe/live-capture.json（每 5 秒落盘一次）
 */
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'

const minutes = Number(process.argv[2] ?? 10)
const outFile = path.join(process.cwd(), 'docs', 'probe', 'live-capture.json')
const records = []
const seen = new Set()
let attached = new Set()

const browser = await chromium.connectOverCDP('http://127.0.0.1:9222')
const ctx = browser.contexts()[0]

const attach = (page) => {
  if (attached.has(page)) return
  attached.add(page)
  console.log('attach page:', page.url().slice(0, 100))
  page.on('response', (response) => {
    void (async () => {
      try {
        const url = response.url()
        if (!/dianping\.com|meituan\.com/.test(url)) return
        if (!/json/.test(response.headers()['content-type'] ?? '')) return
        const body = await response.json()
        const text = JSON.stringify(body)
        if (text.length < 40) return
        const key = `${url.split('?')[0]}|${text.slice(0, 200)}`
        if (seen.has(key)) return
        seen.add(key)
        records.push({
          at: new Date().toISOString(),
          page: page.url().slice(0, 300),
          method: response.request().method(),
          status: response.status(),
          url: url.split('?')[0],
          sample: text.slice(0, 8000),
        })
        console.log(`+ ${url.split('?')[0].slice(0, 120)}`)
      } catch {}
    })()
  })
}

for (const page of ctx.pages()) attach(page)
ctx.on('page', attach)

const flush = () => {
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  fs.writeFileSync(
    outFile,
    JSON.stringify({ updatedAt: new Date().toISOString(), total: records.length, records }, null, 1),
  )
}
const timer = setInterval(flush, 5000)
flush()

const stopAt = Date.now() + minutes * 60_000
console.log(`抓包中（${minutes} 分钟）… 请在打开的 Edge 窗口里点开：交易分析 / 评价分析 / 团单管理 / 预约管理`)
while (Date.now() < stopAt) {
  await new Promise((resolve) => setTimeout(resolve, 1000))
}
clearInterval(timer)
flush()
console.log(`结束，共记录 ${records.length} 条，文件：${outFile}`)
await browser.close()
