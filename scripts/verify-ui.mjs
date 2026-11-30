// Web 端验收：起 API + vite preview -> 登录页 -> 模拟扫码 -> 5 个页面关键交互 -> 截图到 artifacts/ui。
// 用法：pnpm verify:ui（会先 build；API/preview 没起就自己拉起来）
import { mkdirSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { ensureApi, ensurePreview, findBrowser } from './lib/runtime.mjs'

const PORT = 4173
const API_PORT = 8787
const BASE = `http://localhost:${PORT}/#/`
const OUT = 'artifacts/ui'

const executablePath = findBrowser()
const api = await ensureApi(API_PORT)
const preview = await ensurePreview(PORT)
mkdirSync(OUT, { recursive: true })

// 保证从「未登录」开始：即使复用了你正在跑的 API，也先登出
await fetch(`http://127.0.0.1:${API_PORT}/api/auth/logout`, { method: 'POST' }).catch(() => undefined)

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`)
}

const browser = await puppeteer.launch({ executablePath, headless: true, defaultViewport: { width: 1440, height: 900 } })
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text())
})

const goto = async (route) => {
  await page.goto(BASE + route, { waitUntil: 'networkidle0' })
  await page.evaluate(() => document.querySelector('.ms-main')?.scrollTo(0, 0))
}
const clickByText = async (selector, text, timeoutMs = 15000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ok = await page.evaluate(
      (sel, keyword) => {
        const el = [...document.querySelectorAll(sel)].find((node) => node.textContent.includes(keyword))
        if (!el) return false
        el.click()
        return true
      },
      selector,
      text,
    )
    if (ok) return
    await delay(200)
  }
  throw new Error(`没找到「${text}」（selector=${selector}），当前页面：${await page.title()}`)
}
const toastText = () => page.$eval('.ts-toast', (el) => el.textContent.trim()).catch(() => '')

// ---------- 登录 ----------
await goto('overview')
const hasLogin = (await page.$('.login')) !== null
check('未登录时停在登录页', hasLogin)
await page.screenshot({ path: `${OUT}/login.png` })

if (hasLogin) {
  await clickByText('button', '模拟扫码成功')
}
await page.waitForFunction(() => document.querySelectorAll('.ms-kpi').length === 4, { timeout: 20000 })

// 登录后立刻同步一次，保证断言基于最新 seed（而不是上一次遗留的库）
await page.evaluate(async (port) => {
  const start = await fetch(`http://127.0.0.1:${port}/api/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  }).then((r) => r.json())
  for (let i = 0; i < 40; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    const run = await fetch(`http://127.0.0.1:${port}/api/sync/${start.runId}`).then((r) => r.json())
    if (run.status !== 'running') return
  }
}, API_PORT)
await page.reload({ waitUntil: 'networkidle0' })
await page.waitForFunction(() => document.querySelectorAll('.ms-kpi').length === 4, { timeout: 20000 })
const kpiCount = (await page.$$('.ms-kpi')).length
const storeRows = (await page.$$('.ms-table tbody tr')).length
check('登录后直接进入运营总览', kpiCount === 4 && storeRows === 5, `kpi=${kpiCount} rows=${storeRows}`)

const sourceText = await page.$eval('.ms-side__foot', (el) => el.textContent.replace(/\s+/g, ' ').trim())
check('侧栏显示数据来源与同步时间', /同步\s*\d{2}:\d{2}/.test(sourceText), sourceText.slice(0, 60))
check('数据卡片带更新时间戳', (await page.$$('.ms-stamp')).length > 0)

// ---------- 总览交互 ----------
const kpiBefore = await page.$eval('.ms-kpi__value', (el) => el.textContent.trim())
await clickByText('.ts-i-segmented__item', '近 30 天')
await delay(400)
const kpiAfter = await page.$eval('.ms-kpi__value', (el) => el.textContent.trim())
check('切近 30 天后 KPI 变化', kpiBefore !== kpiAfter, `${kpiBefore} -> ${kpiAfter}`)
await page.screenshot({ path: `${OUT}/overview.png` })

await clickByText('button', '导出报表')
await delay(150)
check('导出报表弹 toast', (await toastText()).length > 0)

// ---------- 门店 ----------
await goto('stores')
const storeSwitches = await page.$$('.ms-row .ts-switch')
check('门店列表 5 个接单开关', storeSwitches.length === 5, String(storeSwitches.length))
await storeSwitches[0].click()
await delay(200)
check('门店：写操作提示只读', (await toastText()).includes('只读'), await toastText())
check('门店：同步记录来自后端', (await page.$$('.ms-log__item')).length >= 3)
await page.screenshot({ path: `${OUT}/stores.png` })

// ---------- 排期 ----------
await goto('schedule')
const pendingStat = await page.$eval('.ms-stats .ms-stat:nth-child(2) .ms-stat__value', (el) => el.textContent.trim())
check('排期：待确认数来自后端（21）', pendingStat === '21', pendingStat)
await clickByText('.ms-table tbody button', '确认')
await delay(200)
check('排期：确认预约提示只读', (await toastText()).includes('只读'), await toastText())
await page.evaluate(() => {
  const btn = document.querySelector('.ms-datenav .ts-icon-btn:last-child')
  btn?.click()
})
await delay(400)
const dayLabel = await page.$eval('.ms-datenav__label', (el) => el.textContent.trim())
check('排期：可切到明天', dayLabel.length > 0, dayLabel)
await page.screenshot({ path: `${OUT}/schedule.png` })

// ---------- 评价 ----------
await goto('reviews')
await clickByText('.ts-tab', '已回复')
await delay(300)
const repliedRows = (await page.$$('.ms-review')).length
check('评价：已回复页签有内容', repliedRows > 0, String(repliedRows))

await clickByText('.ts-tab', '待回复')
await delay(300)
await clickByText('.ms-review button', '回复这条')
await delay(250)
check('评价：点「回复这条」打开抽屉', (await page.$('.ts-i-drawer--open')) !== null)
await clickByText('.ts-i-drawer button', '歉意')
await delay(150)
const textareaValue = await page.$eval('.ts-i-drawer textarea', (el) => el.value).catch(() => '')
check('评价：模板一键带入回复文案', textareaValue.length > 20, `${textareaValue.length} 字`)
await page.screenshot({ path: `${OUT}/reviews-drawer.png` })

await clickByText('.ts-i-drawer__footer button', '发布回复')
await delay(300)
check('评价：发布提示只读且关闭抽屉', (await toastText()).includes('只读') && (await page.$('.ts-i-drawer--open')) === null)
check('评价：只读模式下待回复数不变', (await page.$$('.ms-review')).length === 3)

// ---------- 商品 ----------
await goto('products')
await clickByText('.ts-tab', '门店价格矩阵')
await delay(300)
const matrixRows = (await page.$$('.ms-matrix tbody tr')).length
const diffText = await page.$eval('.ms-align', (el) => el.textContent.replace(/\s+/g, ' ').trim())
check('商品：价格矩阵 6 行 + 差异提示', matrixRows === 6 && /处\s*价格/.test(diffText), `${matrixRows} 行 / ${diffText.slice(0, 22)}`)
await page.screenshot({ path: `${OUT}/products-matrix.png` })

await clickByText('.ms-align button', '以基准店对齐')
await delay(200)
check('商品：对齐提示只读', (await toastText()).includes('只读'), await toastText())

// ---------- 刷新免登录 ----------
await goto('overview')
await page.reload({ waitUntil: 'networkidle0' })
const stillIn = (await page.$('.ms-kpi')) !== null && (await page.$('.login')) === null
check('刷新页面后仍免登录', stillIn)

// ---------- 会话失效与一键恢复 ----------
await page.evaluate(async (port) => {
  await fetch(`http://127.0.0.1:${port}/api/auth/_debug/expire`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
}, API_PORT)
await page.reload({ waitUntil: 'networkidle0' })
await page.waitForSelector('.ms-reauth', { timeout: 15000 })
check('登录失效后出现横幅', true)
const staleDataVisible = (await page.$$('.ms-kpi')).length === 4
check('失效后旧数据仍可查看（不白屏）', staleDataVisible)
await page.screenshot({ path: `${OUT}/session-expired.png` })

await clickByText('.ms-reauth button', '重新登录')
await page.waitForSelector('.login--overlay', { timeout: 10000 })
check('点「重新登录」打开登录层', true)
await clickByText('.login--overlay button', '模拟扫码成功')
await page.waitForFunction(() => !document.querySelector('.ms-reauth'), { timeout: 20000 })
const recovered = (await page.$$('.ms-kpi')).length === 4
check('重新登录后横幅消失、数据恢复', recovered)

// ---------- 同步失败告警与恢复 ----------
await page.evaluate(async (port) => {
  await fetch(`http://127.0.0.1:${port}/api/auth/_debug/fail-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
}, API_PORT)
await page.reload({ waitUntil: 'networkidle0' })
await page.waitForSelector('.ms-warnbar', { timeout: 15000 })
const warnText = await page.$eval('.ms-warnbar', (el) => el.textContent.replace(/\s+/g, ' ').trim())
check('同步失败时展示告警条', warnText.includes('reviews'), warnText.slice(0, 44))
await page.screenshot({ path: `${OUT}/sync-warning.png` })

await page.evaluate(async (port) => {
  const start = await fetch(`http://127.0.0.1:${port}/api/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  }).then((r) => r.json())
  for (let i = 0; i < 40; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    const run = await fetch(`http://127.0.0.1:${port}/api/sync/${start.runId}`).then((r) => r.json())
    if (run.status !== 'running') return
  }
}, API_PORT)
await page.reload({ waitUntil: 'networkidle0' })
await page.waitForFunction(() => !document.querySelector('.ms-warnbar'), { timeout: 15000 })
check('同步成功后告警条消失', true)

// ---------- 窄屏 ----------
await page.setViewport({ width: 1024, height: 800 })
await goto('overview')
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
check('1024 宽：无横向溢出', !overflow)
await page.screenshot({ path: `${OUT}/overview-1024.png` })

check('没有未捕获的 JS 错误', errors.length === 0, errors.slice(0, 3).join(' | '))

console.log(`\n汇总: ${results.filter((r) => r.ok).length}/${results.length} 通过，截图在 ${OUT}/`)
await browser.close()
preview.stop()
api.stop()
process.exit(results.every((r) => r.ok) ? 0 : 1)
