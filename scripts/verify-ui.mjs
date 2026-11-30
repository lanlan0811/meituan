// Web 端验收：起 vite preview -> 跑 5 个路由的关键交互 -> 截图到 artifacts/ui。
// 用法：pnpm verify:ui（会先 build；preview 没起就自己拉一个）
import { mkdirSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { ensurePreview, findBrowser } from './lib/runtime.mjs'

const PORT = 4173
const BASE = `http://localhost:${PORT}/#/`
const OUT = 'artifacts/ui'

const executablePath = findBrowser()
const preview = await ensurePreview(PORT)
mkdirSync(OUT, { recursive: true })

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
  if (m.type() === 'error' && !m.text().includes('favicon')) errors.push(m.text())
})

const goto = async (route) => {
  // 每次都重新加载：HashRouter 只改哈希不会重挂组件，状态会残留
  await page.goto(BASE + route, { waitUntil: 'networkidle0' })
  await page.reload({ waitUntil: 'networkidle0' })
  await page.evaluate(() => document.querySelector('.ms-main')?.scrollTo(0, 0))
}

const clickByText = (selector, text) =>
  page.evaluate(
    (sel, keyword) => {
      const el = [...document.querySelectorAll(sel)].find((node) => node.textContent.includes(keyword))
      if (!el) throw new Error(`没找到「${keyword}」`)
      el.click()
    },
    selector,
    text,
  )

// ---------- 运营总览 ----------
await goto('overview')
const kpiCount = (await page.$$('.ms-kpi')).length
const storeRows = (await page.$$('.ms-table tbody tr')).length
check('总览：4 个 KPI、5 行门店', kpiCount === 4 && storeRows === 5, `kpi=${kpiCount} rows=${storeRows}`)

const kpiBefore = await page.$eval('.ms-kpi__value', (el) => el.textContent.trim())
await clickByText('.ts-i-segmented__item', '近 30 天')
await delay(200)
const kpiAfter = await page.$eval('.ms-kpi__value', (el) => el.textContent.trim())
check('总览：切近 30 天后 KPI 变化', kpiBefore !== kpiAfter, `${kpiBefore} -> ${kpiAfter}`)
await page.screenshot({ path: `${OUT}/overview.png` })

await clickByText('button', '导出报表')
await delay(150)
const toastShown = (await page.$('.ts-toast')) !== null
check('总览：导出报表弹 toast', toastShown)
if (toastShown) await page.screenshot({ path: `${OUT}/overview-toast.png` })

// ---------- 门店管理 ----------
await goto('stores')
const switches = await page.$$('.ms-setting .ts-switch')
check('门店：跨店统一设置 3 个开关 + 1 个营业时间', switches.length === 3, String(switches.length))
await switches[0].click()
await delay(150)
const storeToast = await page.$eval('.ts-toast', (el) => el.textContent.trim()).catch(() => '')
check('门店：切换统一设置开关有反馈', storeToast.length > 0, storeToast)
await page.screenshot({ path: `${OUT}/stores.png` })

// ---------- 预约排期 ----------
await goto('schedule')
const pendingBefore = Number(
  await page.$eval('.ms-stats .ms-stat:nth-child(2) .ms-stat__value', (el) => el.textContent.trim()),
)
await clickByText('.ms-table tbody button', '确认')
await delay(200)
const pendingAfter = Number(
  await page.$eval('.ms-stats .ms-stat:nth-child(2) .ms-stat__value', (el) => el.textContent.trim()),
)
check('排期：确认预约后待确认数减 1', pendingAfter === pendingBefore - 1, `${pendingBefore} -> ${pendingAfter}`)
await page.screenshot({ path: `${OUT}/schedule.png` })

// ---------- 评价管理 ----------
await goto('reviews')
await clickByText('.ts-tab', '已回复')
await delay(200)
const repliedRows = (await page.$$('.ms-review')).length
check('评价：已回复页签有内容', repliedRows > 0, String(repliedRows))

await clickByText('.ts-tab', '待回复')
await delay(200)
await clickByText('.ms-review button', '回复这条')
await delay(250)
check('评价：点「回复这条」打开抽屉', (await page.$('.ts-i-drawer--open')) !== null)
await page.screenshot({ path: `${OUT}/reviews-drawer.png` })

await clickByText('.ts-i-drawer button', '歉意')
await delay(150)
const textareaValue = await page.$eval('.ts-i-drawer textarea', (el) => el.value).catch(() => '')
check('评价：模板一键带入回复文案', textareaValue.length > 20, `${textareaValue.length} 字`)

const pendingReviews = (await page.$$('.ms-review')).length
await clickByText('.ts-i-drawer__footer button', '发布')
await delay(300)
const closed = (await page.$('.ts-i-drawer--open')) === null
const reviewsAfter = (await page.$$('.ms-review')).length
check(
  '评价：发布后抽屉关闭且待回复减 1',
  closed && reviewsAfter === pendingReviews - 1,
  `${pendingReviews} -> ${reviewsAfter}`,
)

await clickByText('.ms-review button', '回复这条')
await delay(250)
await page.keyboard.press('Escape')
await delay(250)
check('评价：ESC 关闭抽屉', (await page.$('.ts-i-drawer--open')) === null)

// ---------- 团购商品 ----------
await goto('products')
await clickByText('.ts-tab', '门店价格矩阵')
await delay(250)
const matrixRows = (await page.$$('.ms-matrix tbody tr')).length
const diffText = await page.$eval('.ms-align', (el) => el.textContent.trim())
check(
  '商品：价格矩阵 6 行 + 差异提示',
  matrixRows === 6 && /处\s*价格/.test(diffText),
  `${matrixRows} 行 / ${diffText.slice(0, 20)}`,
)
await page.screenshot({ path: `${OUT}/products-matrix.png` })

await clickByText('.ms-align button', '以基准店对齐')
await delay(300)
const diffAfter = await page.$eval('.ms-align', (el) => el.textContent.trim())
check('商品：一键对齐后差异归零', /(^|[^0-9])0 处/.test(diffAfter), diffAfter.slice(0, 20))

await clickByText('.ts-tab', '套餐列表')
await delay(200)
await page.screenshot({ path: `${OUT}/products-list.png` })

// ---------- 窄屏 ----------
await page.setViewport({ width: 1024, height: 800 })
await goto('overview')
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
check('1024 宽：无横向溢出（外壳切成单列）', !overflow)
await page.screenshot({ path: `${OUT}/overview-1024.png` })

check('没有未捕获的 JS 错误', errors.length === 0, errors.slice(0, 3).join(' | '))

console.log(`\n汇总: ${results.filter((r) => r.ok).length}/${results.length} 通过，截图在 ${OUT}/`)
await browser.close()
preview.stop()
process.exit(results.every((r) => r.ok) ? 0 : 1)
