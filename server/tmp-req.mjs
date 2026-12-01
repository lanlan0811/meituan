import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'

const browser = await chromium.connectOverCDP('http://127.0.0.1:9222')
const ctx = browser.contexts()[0]
const page = ctx.pages().find((p) => p.url().includes('merchant-platform')) ?? ctx.pages()[0]
const outFile = path.join(process.cwd(), 'docs', 'probe', `requests-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)

const INTEREST = /review\/list|review\/shop\/dataList|review\/recentStats|general\/shoplist|product\/list|dealgroup\/queryDealCount|shopranklist|review\/overview/
const captured = []
page.on('request', (request) => {
  if (!INTEREST.test(request.url())) return
  captured.push({
    method: request.method(),
    url: request.url().split('?')[0],
    query: Object.fromEntries(new URL(request.url()).searchParams.entries()),
    postData: request.postData()?.slice(0, 3000),
    contentType: request.headers()['content-type'],
  })
})

const kill = async () => {
  for (const t of [page, ...page.frames()]) {
    await t.evaluate(() => {
      document.querySelectorAll('.driver-overlay,.driver-popover,.driver-highlighted-element,.driver-stage').forEach((e) => e.remove())
      document.body?.classList.remove('driver-active')
    }).catch(() => {})
  }
}
const clickTitle = async (text) => {
  await kill()
  const loc = page.locator('span.title', { hasText: new RegExp(`^${text}$`) }).first()
  if ((await loc.count()) === 0) return false
  await loc.click({ force: true }).catch(() => {})
  await page.waitForTimeout(1200)
  return true
}
const clickText = async (text) => {
  await kill()
  const loc = page.getByText(text, { exact: true }).first()
  if ((await loc.count()) === 0) return false
  await loc.click({ force: true }).catch(() => {})
  await page.waitForTimeout(2500)
  return true
}

console.log('评价管理:', await clickTitle('评价管理'), '门店评价:', await clickText('门店评价'))
await page.waitForTimeout(9000)
console.log('团购:', await clickTitle('团购'), '团单管理:', await clickText('团单管理'))
await page.waitForTimeout(9000)

const uniq = new Map()
for (const item of captured) {
  const key = `${item.method} ${item.url}`
  if (!uniq.has(key)) uniq.set(key, item)
}
for (const [key, item] of uniq) {
  console.log('---', key)
  console.log('    query:', JSON.stringify(item.query))
  if (item.postData) console.log('    body:', item.postData.slice(0, 400))
  if (item.contentType) console.log('    ct:', item.contentType)
}

fs.mkdirSync(path.dirname(outFile), { recursive: true })
fs.writeFileSync(outFile, JSON.stringify([...uniq.values()], null, 1))
console.log('written', outFile)
await browser.close()
