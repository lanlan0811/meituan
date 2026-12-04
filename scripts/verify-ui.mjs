// Web 端验收：API + vite preview → 登录页 → 模拟扫码 → 写模式全链路（回复/撤销、批量、改价、对齐、
// 新建套餐、设置持久化、模板/草稿、操作记录、CSV 导出）→ 既有筛选/会话/告警/窄屏用例 → 截图到 artifacts/ui。
// 用法：pnpm verify:ui（会先 build；API/preview 没起就自己拉起来）
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { apiFetch, ensureApi, ensurePreview, findBrowser } from './lib/runtime.mjs'

const PORT = 4173
const API_PORT = 8787
const BASE = `http://localhost:${PORT}/#/`
const OUT = 'artifacts/ui'
const DOWNLOADS = path.join(OUT, 'downloads')

const executablePath = findBrowser()
const api = await ensureApi(API_PORT)
const preview = await ensurePreview(PORT)
mkdirSync(OUT, { recursive: true })
rmSync(DOWNLOADS, { recursive: true, force: true })
mkdirSync(DOWNLOADS, { recursive: true })

// 保证从「未登录」开始：即使复用了你正在跑的 API，也先登出
await apiFetch(`http://127.0.0.1:${API_PORT}/api/auth/logout`, { method: 'POST' }).catch(() => undefined)

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`)
}

const browser = await puppeteer.launch({ executablePath, headless: true, defaultViewport: { width: 1440, height: 900 } })
const page = await browser.newPage()
const errors = []
const badResponses = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text())
})
page.on('response', (res) => {
  if (res.status() >= 400) badResponses.push(`${res.status()} ${res.request().method()} ${res.url()}`)
})

const cdp = await page.createCDPSession()
await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: path.resolve(DOWNLOADS) })

const goto = async (route) => {
  await page.goto(BASE + route, { waitUntil: 'networkidle0' })
  await page.evaluate(() => document.querySelector('.ms-main')?.scrollTo(0, 0))
}
const waitFor = (fn, timeout = 15000) => page.waitForFunction(fn, { timeout })
const count = async (selector) => (await page.$$(selector)).length
const textOf = (selector) =>
  page.$eval(selector, (el) => el.textContent.replace(/\s+/g, ' ').trim()).catch(() => '')
const toastText = () => page.$eval('.ts-toast', (el) => el.textContent.trim()).catch(() => '')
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
  throw new Error(`没找到「${text}」（selector=${selector}）`)
}
/** React 受控输入：用原生 setter + input 事件，避免 value 直接赋值不触发 onChange */
const setInput = (selector, value) =>
  page.evaluate(
    (sel, val) => {
      const el = document.querySelector(sel)
      if (!el) return false
      const setter = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value')?.set
      setter?.call(el, val)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    },
    selector,
    value,
  )
const undoFromToast = async (timeout = 10000) => {
  await page.waitForSelector('.ts-toast__action', { timeout })
  const label = await page.$eval('.ts-toast__action', (el) => el.textContent.trim())
  await page.click('.ts-toast__action')
  return label
}
const storeScopeValue = () =>
  page.$eval('#store-scope', (el) => el.getAttribute('data-value') ?? '').catch(() => '')
const openStoreMenu = async () => {
  if (await page.$('[role="listbox"]')) await page.keyboard.press('Escape')
  await page.click('#store-scope')
  await page.waitForSelector('[role="listbox"]', { timeout: 10000 })
}
const pickStore = async (value) => {
  await openStoreMenu()
  await page.click(`[role="option"][data-value="${value}"]`)
  await waitFor(() => document.querySelector('[role="listbox"]') === null, 10000)
}
const resetMockState = async () => {
  await page.evaluate(async (port) => {
    const token = document.querySelector('meta[name="api-token"]')?.getAttribute('content') ?? ''
    await fetch(`http://127.0.0.1:${port}/api/auth/_debug/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-token': token },
      body: '{}',
    })
  }, API_PORT)
  await page.reload({ waitUntil: 'networkidle0' })
  await waitFor(() => document.querySelectorAll('.ms-kpi').length === 4, 20000)
}
const runSync = async () => {
  await page.evaluate(async (port) => {
    const token = document.querySelector('meta[name="api-token"]')?.getAttribute('content') ?? ''
    const start = await fetch(`http://127.0.0.1:${port}/api/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-token': token },
      body: '{}',
    }).then((r) => r.json())
    for (let i = 0; i < 40; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250))
      const run = await fetch(`http://127.0.0.1:${port}/api/sync/${start.runId}`, {
        headers: { 'x-api-token': token },
      }).then((r) => r.json())
      if (run.status !== 'running') return
    }
  }, API_PORT)
}

// ---------- 登录 ----------
await goto('overview')
const hasLogin = (await page.$('.login')) !== null
check('未登录时停在登录页', hasLogin)
await page.screenshot({ path: `${OUT}/login.png` })

if (hasLogin) await clickByText('button', '模拟扫码成功')
await waitFor(() => document.querySelectorAll('.ms-kpi').length === 4, 20000)

// 每次验收都从确定的 demo 状态开始，避免上一次运行留下的审计/设置干扰断言
await resetMockState()
check('登录后直接进入运营总览', (await page.$$('.ms-kpi')).length === 4 && (await count('.ms-table tbody tr')) === 5)

const sourceText = await textOf('.ms-side__foot')
check('侧栏显示数据来源与同步时间', /同步\s*\d{2}:\d{2}/.test(sourceText), sourceText.slice(0, 70))
check('侧栏有数据源徽标：模拟数据 · 可撤销', await textOf('.ms-side__foot .ms-source').then((t) => t.includes('模拟数据 · 可撤销')))
check('数据卡片带更新时间戳', (await count('.ms-stamp')) > 0)

// ---------- 诊断对话框 ----------
await clickByText('.ms-side__actions button', '诊断')
// 等数据真的到了（副标题里也有「运行状态」四个字，不能用它判断）
await waitFor(() => Boolean(document.querySelector('.ms-diag-dialog .ms-diag-sum')))
const diagText = await textOf('.ms-diag-dialog')
check(
  '诊断对话框按「运行状态 / 文件位置」分组',
  diagText.includes('运行状态') && diagText.includes('文件位置') && diagText.includes('写操作审计'),
  diagText.slice(0, 80),
)
check('诊断对话框显示数据库与日志路径', diagText.includes('app.db') && diagText.includes('数据库'), '')
await clickByText('.ms-diag-dialog button', '关闭')
await waitFor(() => document.querySelector('.ms-diag-dialog') === null)
check('诊断对话框可关闭', (await page.$('.ms-diag-dialog')) === null)

// ---------- 导出 CSV ----------
await page.screenshot({ path: `${OUT}/overview.png` })
await clickByText('button', '导出报表')
let downloaded = ''
// 下载与 toast 同时观察：toast 只停 2.6s，等文件落盘后再读可能已经消失
let exportToast = ''
for (let i = 0; i < 40; i += 1) {
  await delay(200)
  exportToast = (await toastText()) || exportToast
  const files = readdirSync(DOWNLOADS).filter((name) => name.endsWith('.csv'))
  if (files.length) {
    downloaded = files[0]
    break
  }
}
const downloadPath = path.join(DOWNLOADS, downloaded)
let csvText = ''
if (downloaded && existsSync(downloadPath)) csvText = readFileSync(downloadPath, 'utf8')
check(
  '总览导出 CSV：文件落盘且含表头',
  csvText.includes('门店') && csvText.includes('核销额(元)') && csvText.split(/\r\n/).length >= 6,
  downloaded || '没有生成文件',
)
check('导出成功后 toast 提示文件名', exportToast.includes('.csv'), exportToast)

// ---------- 店铺筛选 ----------
check('侧栏有全局店铺筛选', (await page.$('#store-scope')) !== null)
await waitFor(() => {
  const el = document.querySelector('#store-scope')
  return el !== null && !el.disabled
})

await openStoreMenu()
const menuState = await page.evaluate(() => {
  const menu = document.querySelector('[role="listbox"]')
  if (!menu) return null
  const menuStyle = getComputedStyle(menu)
  const items = [...menu.querySelectorAll('[role="option"]')]
  const itemStyle = items[0] ? getComputedStyle(items[0]) : null
  const selected = menu.querySelector('[role="option"][aria-selected="true"]')
  return {
    position: menuStyle.position,
    radius: menuStyle.borderRadius,
    shadow: menuStyle.boxShadow,
    itemRadius: itemStyle?.borderRadius ?? '',
    count: items.length,
    selectedText: selected?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    triggerExpanded: document.querySelector('#store-scope')?.getAttribute('aria-expanded'),
  }
})
check(
  '下拉菜单使用统一设计样式',
  menuState?.position === 'fixed' &&
    menuState.radius !== '0px' &&
    menuState.shadow !== 'none' &&
    menuState.itemRadius !== '0px' &&
    menuState.count === 6 &&
    menuState.triggerExpanded === 'true',
  `position=${menuState?.position} items=${menuState?.count}`,
)
check('下拉菜单默认选中全部门店', menuState?.selectedText.includes('全部门店') ?? false, menuState?.selectedText)
await page.screenshot({ path: `${OUT}/store-select-open.png` })
await page.keyboard.press('Escape')
await waitFor(() => document.querySelector('[role="listbox"]') === null, 5000)
check('Esc 关闭下拉菜单', true)

await pickStore('nanshan')
await waitFor(
  () =>
    document.querySelector('.ms-sub')?.textContent?.includes('南山旗舰店') &&
    document.querySelectorAll('.ms-kpi').length === 4,
)
const scopedKpi = await page.$eval('.ms-kpi__value', (el) => el.textContent.trim())
check(
  '选店后总览按店收敛',
  (await count('.ms-table tbody tr')) === 1 && (await storeScopeValue()) === 'nanshan',
  scopedKpi,
)
await page.reload({ waitUntil: 'networkidle0' })
await waitFor(() => document.querySelector('#store-scope')?.getAttribute('data-value') === 'nanshan')
check('刷新后店铺筛选保持', true)

// 评价页跟随全局筛选
await goto('reviews')
await waitFor(
  () =>
    document.querySelector('.ms-sub')?.textContent?.includes('南山旗舰店') &&
    document.querySelectorAll('.ms-review').length === 1,
)
await page.screenshot({ path: `${OUT}/reviews-store-scoped.png` })
check('评价页跟随店铺筛选', (await count('.ms-review')) === 1)

// 价格矩阵按店列
await goto('products')
await waitFor(() => {
  const el = document.querySelector('#store-scope')
  return el !== null && !el.disabled
})
await pickStore('luohu')
await clickByText('.ts-tab', '门店价格矩阵')
await waitFor(() => document.querySelector('th.is-scoped') !== null)
check(
  '价格矩阵标出当前店并按店算差异',
  (await textOf('th.is-scoped')).includes('罗湖') && /处/.test(await textOf('.ms-align')),
)
await page.screenshot({ path: `${OUT}/products-store-scoped.png` })
await page.reload({ waitUntil: 'networkidle0' })
await waitFor(() => document.querySelector('#store-scope')?.getAttribute('data-value') === 'luohu')
check('切页/刷新后筛选保持', true)

await goto('stores')
await waitFor(() => document.querySelectorAll('.ms-row').length === 1)
check('门店页按店收敛', (await count('.ms-row')) === 1)
await clickByText('.ms-top__actions button', '查看全部门店')
await waitFor(() => document.querySelectorAll('.ms-row').length === 5)
check('清除筛选后恢复全部门店', (await count('.ms-row')) === 5)
await page.reload({ waitUntil: 'networkidle0' })
await waitFor(() => document.querySelector('#store-scope')?.getAttribute('data-value') === '')
check('清除筛选后刷新不再回到单店', true)

// 失效的筛选 id 自动回退
await page.evaluate(() => localStorage.setItem('dental-ops.store-scope', 'ghost-store'))
await page.reload({ waitUntil: 'networkidle0' })
await waitFor(() => document.querySelector('#store-scope')?.getAttribute('data-value') === '')
check('失效的店铺筛选自动回退全部门店', (await count('.ms-row')) === 5)

// ---------- 写模式：回复 → 撤销 ----------
await goto('reviews')
await clickByText('.ts-tab', '待回复')
await waitFor(() => document.querySelectorAll('.ms-review').length === 3)
await clickByText('.ms-review button', '回复这条')
await waitFor(() => document.querySelector('.ts-i-drawer--open') !== null)
await clickByText('.ts-i-drawer button', '歉意')
const textareaValue = await page.$eval('.ts-i-drawer textarea', (el) => el.value)
check('评价：模板一键带入回复文案', textareaValue.length > 20, `${textareaValue.length} 字`)
await page.screenshot({ path: `${OUT}/reviews-drawer.png` })

await clickByText('.ts-i-drawer__footer button', '发布回复')
await waitFor(() => document.querySelector('.ts-i-modal--confirm') !== null)
const confirmCopy = await textOf('.ts-i-modal--confirm')
check('回复：确认框说明模拟数据可撤销', confirmCopy.includes('可') && confirmCopy.includes('撤销'), confirmCopy.slice(0, 40))
await page.screenshot({ path: `${OUT}/reviews-confirm.png` })
await clickByText('.ts-i-modal--confirm button', '确认发布')
await waitFor(() => document.querySelectorAll('.ms-review').length === 2)
check('回复：待回复 3 → 2', (await count('.ms-review')) === 2)
check('回复：toast 带「撤销」动作', (await undoFromToast()) === '撤销')
await waitFor(() => document.querySelectorAll('.ms-review').length === 3)
check('回复：点 toast 撤销后恢复 3 条', (await count('.ms-review')) === 3)

await goto('activity')
await waitFor(() => document.querySelectorAll('.ms-activity__row').length >= 2)
const activityText = await textOf('.ms-activity')
check(
  '操作记录：出现已撤销记录与撤销审计',
  activityText.includes('已撤销') && activityText.includes('撤销记录'),
  activityText.slice(0, 60),
)
await page.screenshot({ path: `${OUT}/activity.png` })

// ---------- 批量回复 → 撤销 ----------
await goto('reviews')
await clickByText('button', '批量回复')
await waitFor(() => document.querySelectorAll('.ms-batch-item').length === 3)
await page.evaluate(() => {
  const inputs = [...document.querySelectorAll('.ms-batch-item input')]
  inputs.slice(0, 2).forEach((input) => input.click())
})
await setInput('.ts-i-drawer textarea', '感谢反馈，我们已经调整了周末排班与价格公示。')
await clickByText('.ts-i-drawer__footer button', '发布 2 条回复')
await waitFor(() => document.querySelector('.ts-i-modal--confirm') !== null)
await clickByText('.ts-i-modal--confirm button', '确认批量发布')
await waitFor(() => document.querySelectorAll('.ms-review').length === 1)
check('批量回复：待回复 3 → 1', (await count('.ms-review')) === 1)
await undoFromToast()
await waitFor(() => document.querySelectorAll('.ms-review').length === 3)
check('批量回复：一次撤销全部恢复', (await count('.ms-review')) === 3)

// ---------- 改价 → 撤销 ----------
await goto('products')
await clickByText('.ts-tab', '门店价格矩阵')
await waitFor(() => document.querySelectorAll('.ms-matrix tbody tr').length === 6)
const diffsBefore = await textOf('.ms-align')
await page.screenshot({ path: `${OUT}/products-matrix.png` })
const priceTarget = await page.evaluate(() => {
  const btn = document.querySelector('.ms-price-btn--diff')
  if (!btn) return null
  const row = btn.closest('tr')
  const meta = row?.querySelector('.ms-prod__meta')?.textContent ?? ''
  const base = Number((meta.match(/(\d+)/) ?? [])[1] ?? 0)
  return { base }
})
check('改价：找到与基准价不一致的单元格', priceTarget !== null && priceTarget.base > 0, JSON.stringify(priceTarget))
await page.evaluate(() => document.querySelector('.ms-price-btn--diff')?.click())
await waitFor(() => document.querySelectorAll('.ts-i-modal .ts-input').length === 1)
await setInput('.ts-i-modal .ts-input', String(priceTarget?.base ?? 0))
await clickByText('.ts-dialog__footer button', '保存价格')
await waitFor(() => document.querySelector('.ts-i-modal') === null)
const diffsAfter = await textOf('.ms-align')
check('改价：改成基准价后差异数减少', diffsAfter !== diffsBefore, `${diffsBefore.slice(0, 20)} → ${diffsAfter.slice(0, 20)}`)
await undoFromToast()
const beforeDiffCount = Number((diffsBefore.match(/(\d+)\s*处/) ?? [])[1] ?? 0)
for (let i = 0; i < 40; i += 1) {
  if ((await textOf('.ms-align')).includes(`${beforeDiffCount} 处`)) break
  await delay(150)
}
check('改价：撤销后差异数恢复', (await textOf('.ms-align')) === diffsBefore, `${beforeDiffCount} 处`)


// ---------- 一键对齐 → 撤销 ----------
await page.evaluate(() => {
  const button = [...document.querySelectorAll('.ms-align button')].find((el) => el.textContent.includes('对齐'))
  button?.click()
})
await waitFor(() => document.querySelector('.ts-i-modal--confirm') !== null)
await clickByText('.ts-i-modal--confirm button', '确认对齐')
await waitFor(() => /0 处/.test(document.querySelector('.ms-align')?.textContent ?? ''))
check('对齐：差异归零', /0 处/.test(await textOf('.ms-align')))
await undoFromToast()
await waitFor(() => !/0 处/.test(document.querySelector('.ms-align')?.textContent ?? ''))
check('对齐：撤销后差异恢复', !/0 处/.test(await textOf('.ms-align')))

// ---------- 新建套餐 → 撤销 ----------
await clickByText('.ts-tab', '套餐列表')
await clickByText('.ms-top__actions button', '新建套餐')
await waitFor(() => document.querySelector('.ts-i-drawer--open') !== null)
await page.evaluate(() => {
  const inputs = [...document.querySelectorAll('.ts-i-drawer .ts-input')]
  const set = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value')?.set
    setter?.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  if (inputs[0]) set(inputs[0], '验收套餐')
  if (inputs[1]) set(inputs[1], '洁牙 · 验收用')
  if (inputs[2]) set(inputs[2], '128')
  if (inputs[3]) set(inputs[3], '20')
})
await page.evaluate(() => document.querySelector('.ms-check-list .ts-check input')?.click())
await clickByText('.ts-i-drawer__footer button', '创建套餐')
await waitFor(() => document.querySelectorAll('.ms-page--products .ms-table tbody tr').length === 7)
check('新建套餐：套餐列表 +1', (await count('.ms-page--products .ms-table tbody tr')) === 7)
await clickByText('.ts-tab', '门店价格矩阵')
await waitFor(() => document.querySelectorAll('.ms-matrix tbody tr').length === 7)
check('新建套餐：价格矩阵 +1 行', (await count('.ms-matrix tbody tr')) === 7)
await undoFromToast()
await waitFor(() => document.querySelectorAll('.ms-matrix tbody tr').length === 6)
check('新建套餐：撤销后消失', (await count('.ms-matrix tbody tr')) === 6)

// ---------- 营业设置持久化 ----------
await goto('stores')
await waitFor(() => document.querySelector('#business-hours') !== null)
await setInput('#business-hours', '10:00 – 21:00')
await setInput('#cut-off', '30')
await clickByText('.ms-form__actions button', '保存设置')
await delay(500)
await page.reload({ waitUntil: 'networkidle0' })
await waitFor(() => document.querySelector('#business-hours') !== null)
const savedHours = await page.$eval('#business-hours', (el) => el.value)
check('营业设置：保存后刷新仍在', savedHours === '10:00 – 21:00', savedHours)
await page.screenshot({ path: `${OUT}/stores.png` })

// ---------- 接单开关 → 撤销 ----------
await waitFor(() => document.querySelector('[aria-label="南山旗舰店接单开关"]') !== null)
await page.click('[aria-label="南山旗舰店接单开关"]')
await waitFor(() => document.querySelector('.ms-row')?.textContent?.includes('已暂停接单') ?? false)
check('接单开关：切换后门店状态变化', (await textOf('.ms-row')).includes('已暂停接单'))
await undoFromToast()
await waitFor(() => document.querySelector('.ms-row')?.textContent?.includes('接单中') ?? false)
check('接单开关：撤销后恢复接单', (await textOf('.ms-row')).includes('接单中'))

// ---------- 模板：新增 → 在回复抽屉出现 → 删除 ----------
await goto('reviews')
await clickByText('.ms-card__head button', '管理模板')
await waitFor(() => document.querySelector('.ts-i-modal .ms-template-edit') !== null)
await clickByText('.ts-dialog__footer button', '新增一条')
await waitFor(() => document.querySelectorAll('.ts-i-modal .ms-template-edit').length === 4)
await page.evaluate(() => {
  const blocks = [...document.querySelectorAll('.ts-i-modal .ms-template-edit')]
  const block = blocks.at(-1)
  const input = block?.querySelector('input')
  const textarea = block?.querySelector('textarea')
  const set = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value')?.set
    setter?.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  if (input) set(input, '验收模板')
  if (textarea) set(textarea, '这是一条验收用的模板内容，用来验证模板管理链路。')
})
await clickByText('.ts-dialog__footer button', '保存模板')
await waitFor(() => document.querySelector('.ts-i-modal') === null)
await clickByText('.ms-review button', '回复这条')
await waitFor(() => document.querySelector('.ts-i-drawer--open') !== null)
check('模板：新增后出现在回复抽屉', (await textOf('.ms-templates')).includes('验收模板'))
await page.keyboard.press('Escape')
await waitFor(() => document.querySelector('.ts-i-drawer--open') === null)

await clickByText('.ms-card__head button', '管理模板')
await waitFor(() => document.querySelector('.ts-i-modal .ms-template-edit') !== null)
await page.evaluate(() => {
  const block = [...document.querySelectorAll('.ts-i-modal .ms-template-edit')].find(
    (item) => item.querySelector('input')?.value === '验收模板',
  )
  block?.querySelector('.ts-btn--ghost')?.click()
})
await clickByText('.ts-dialog__footer button', '保存模板')
await waitFor(() => document.querySelector('.ts-i-modal') === null)
await clickByText('.ms-review button', '回复这条')
await waitFor(() => document.querySelector('.ts-i-drawer--open') !== null)
check('模板：删除后不再出现在回复抽屉', !(await textOf('.ms-templates')).includes('验收模板'))

// ---------- 草稿：保存 → 重开回填 ----------
await setInput('.ts-i-drawer textarea', '这是一段保存到本机的回复草稿。')
await clickByText('.ts-i-drawer__footer button', '保存草稿')
await waitFor(() => document.querySelector('.ts-i-drawer--open') === null)
await clickByText('.ms-review button', '回复这条')
await waitFor(() => document.querySelector('.ts-i-drawer--open') !== null)
const draftValue = await page.$eval('.ts-i-drawer textarea', (el) => el.value)
check('草稿：保存后重开自动回填', draftValue.includes('保存到本机的回复草稿'), draftValue.slice(0, 20))
check('草稿：抽屉提示已载入草稿', (await textOf('.ts-i-drawer')).includes('已自动载入'))
await page.keyboard.press('Escape')
await waitFor(() => document.querySelector('.ts-i-drawer--open') === null)

// 草稿由服务端在回复成功时删除，这里不用手动清理


// ---------- 操作记录页（页面内撤销） ----------
await goto('activity')
await waitFor(() => document.querySelectorAll('.ms-activity__row').length > 0)
check('操作记录：列表展示时间/来源/状态', (await textOf('.ms-activity__row')).includes('模拟数据 · 可撤销'))

await goto('reviews')
await waitFor(() => document.querySelectorAll('.ms-review').length === 3)
await clickByText('.ms-review button', '回复这条')
await waitFor(() => document.querySelector('.ts-i-drawer--open') !== null)
await setInput('.ts-i-drawer textarea', '这条回复用来验证操作记录页的撤销按钮。')
await clickByText('.ts-i-drawer__footer button', '发布回复')
await waitFor(() => document.querySelector('.ts-i-modal--confirm') !== null)
await clickByText('.ts-i-modal--confirm button', '确认发布')
await waitFor(() => document.querySelectorAll('.ms-review').length === 2)

await goto('activity')
await waitFor(() => document.querySelectorAll('.ms-activity__row button').length >= 1)
const undoableRows = await count('.ms-activity__row button')
check('操作记录：可撤销记录带撤销按钮', undoableRows >= 1, `${undoableRows} 个`)
await page.screenshot({ path: `${OUT}/activity.png` })
await clickByText('.ms-activity__row button', '撤销')
await waitFor(() => (document.querySelector('.ts-toast')?.textContent ?? '').includes('已撤销'))
check('操作记录：页面内撤销成功', (await toastText()).includes('已撤销'), await toastText())
await goto('reviews')
await waitFor(() => document.querySelectorAll('.ms-review').length === 3)
check('操作记录：撤销后评价回到待回复', (await count('.ms-review')) === 3)

// ---------- 刷新免登录 ----------
await goto('overview')
await page.reload({ waitUntil: 'networkidle0' })
check('刷新页面后仍免登录', (await page.$('.ms-kpi')) !== null && (await page.$('.login')) === null)

// ---------- 会话失效与一键恢复 ----------
await page.evaluate(async (port) => {
  const token = document.querySelector('meta[name="api-token"]')?.getAttribute('content') ?? ''
  await fetch(`http://127.0.0.1:${port}/api/auth/_debug/expire`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-token': token },
    body: '{}',
  })
}, API_PORT)
await page.reload({ waitUntil: 'networkidle0' })
await page.waitForSelector('.ms-reauth', { timeout: 15000 })
check('登录失效后出现横幅', true)
check('失效后旧数据仍可查看（不白屏）', (await page.$$('.ms-kpi')).length === 4)
await page.screenshot({ path: `${OUT}/session-expired.png` })

await clickByText('.ms-reauth button', '重新登录')
await page.waitForSelector('.login--overlay', { timeout: 10000 })
check('点「重新登录」打开登录层', true)
await clickByText('.login--overlay button', '模拟扫码成功')
await waitFor(() => !document.querySelector('.ms-reauth'), 20000)
check('重新登录后横幅消失、数据恢复', (await page.$$('.ms-kpi')).length === 4)

// ---------- 同步失败告警与恢复 ----------
await page.evaluate(async (port) => {
  const token = document.querySelector('meta[name="api-token"]')?.getAttribute('content') ?? ''
  await fetch(`http://127.0.0.1:${port}/api/auth/_debug/fail-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-token': token },
    body: '{}',
  })
}, API_PORT)
await page.reload({ waitUntil: 'networkidle0' })
await page.waitForSelector('.ms-warnbar', { timeout: 15000 })
const warnText = await textOf('.ms-warnbar')
check('同步失败时展示告警条', warnText.includes('reviews'), warnText.slice(0, 44))
await page.screenshot({ path: `${OUT}/sync-warning.png` })

await runSync()
await page.reload({ waitUntil: 'networkidle0' })
await waitFor(() => !document.querySelector('.ms-warnbar'))
check('同步成功后告警条消失', true)

// ---------- 窄屏 1024：确认框/抽屉不溢出 ----------
await page.setViewport({ width: 1024, height: 800 })
await goto('overview')
check('1024 宽：无横向溢出', !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)))
await page.screenshot({ path: `${OUT}/overview-1024.png` })

await waitFor(() => {
  const el = document.querySelector('#store-scope')
  return el !== null && !el.disabled
})
await openStoreMenu()
const menuBox = await page.$eval('[role="listbox"]', (el) => {
  const rect = el.getBoundingClientRect()
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
})
await page.keyboard.press('ArrowDown')
const focusedRole = await page.evaluate(() => document.activeElement?.getAttribute('role') ?? '')
await page.keyboard.press('Escape')
await waitFor(() => document.querySelector('[role="listbox"]') === null, 5000)
await page.screenshot({ path: `${OUT}/store-select-1024.png` })
check(
  '1024 宽：下拉不被侧栏裁切且键盘可操作',
  menuBox.left >= 0 &&
    menuBox.top >= 0 &&
    menuBox.right <= 1025 &&
    menuBox.bottom <= 801 &&
    focusedRole === 'option',
  `box=${Math.round(menuBox.left)},${Math.round(menuBox.top)}-${Math.round(menuBox.right)},${Math.round(menuBox.bottom)}`,
)

await goto('reviews')
await waitFor(() => document.querySelectorAll('.ms-review').length === 3)
await clickByText('.ms-review button', '回复这条')
await waitFor(() => document.querySelector('.ts-i-drawer--open') !== null)
await clickByText('.ts-i-drawer__footer button', '发布回复')
await waitFor(() => document.querySelector('.ts-i-modal--confirm') !== null)
const layoutState = await page.evaluate(() => {
  const drawer = document.querySelector('.ts-i-drawer__panel')?.getBoundingClientRect()
  const dialog = document.querySelector('.ts-i-modal--confirm .ts-dialog')?.getBoundingClientRect()
  return {
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    drawerRight: drawer?.right ?? 0,
    dialogRight: dialog?.right ?? 0,
    dialogLeft: dialog?.left ?? 0,
  }
})
await page.screenshot({ path: `${OUT}/reviews-confirm-1024.png` })
await clickByText('.ts-i-modal--confirm button', '取消')
await waitFor(() => document.querySelector('.ts-i-modal--confirm') === null)
await page.keyboard.press('Escape')
await waitFor(() => document.querySelector('.ts-i-drawer--open') === null)
check(
  '1024 宽：抽屉与确认框不溢出、无横向滚动',
  !layoutState.overflow && layoutState.drawerRight <= 1025 && layoutState.dialogRight <= 1025 && layoutState.dialogLeft >= 0,
  `overflow=${layoutState.overflow} drawer=${Math.round(layoutState.drawerRight)} dialog=${Math.round(layoutState.dialogLeft)}-${Math.round(layoutState.dialogRight)}`,
)
check('1024 宽：评价抽屉/确认框可用', true)

check(
  '没有未捕获的 JS 错误',
  errors.length === 0,
  `${errors.slice(0, 3).join(' | ')}${badResponses.length ? ` || 4xx: ${badResponses.slice(0, 4).join(' | ')}` : ''}`,
)

console.log(`\n汇总: ${results.filter((r) => r.ok).length}/${results.length} 通过，截图在 ${OUT}/`)
await browser.close()
preview.stop()
api.stop()
process.exit(results.every((r) => r.ok) ? 0 : 1)
