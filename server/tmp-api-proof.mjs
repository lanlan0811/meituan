import { chromium } from 'playwright-core'

const browser = await chromium.connectOverCDP('http://127.0.0.1:9222')
const ctx = browser.contexts()[0]
const page = ctx.pages().find((p) => p.url().includes('merchant-platform')) ?? ctx.pages()[0]

const kill = async () => {
  for (const t of [page, ...page.frames()]) {
    await t.evaluate(() => {
      document.querySelectorAll('.driver-overlay,.driver-popover,.driver-highlighted-element,.driver-stage').forEach((e) => e.remove())
      document.body?.classList.remove('driver-active')
    }).catch(() => {})
  }
}

// 1) 通过门店选择器切到「中医门诊」（有真实评价的门店）
await kill()
const opened = await page.evaluate(() => {
  const first = document.body.innerText.split('\n')[0].trim()
  const el = [...document.querySelectorAll('*')].find((e) => (e.textContent ?? '').trim() === first && e.getBoundingClientRect().width > 0)
  el?.click()
  return !!el
})
await page.waitForTimeout(2000)
const picked = await page.evaluate(() => {
  const el = [...document.querySelectorAll('.shop-item')].find((e) => (e.textContent ?? '').includes('中医门诊'))
  el?.click()
  return !!el
})
await page.waitForTimeout(4000)
console.log('selector opened:', opened, 'picked 中医门诊:', picked)

// 2) 纯 API 取数：当前门店 id 来自 cityshop，评价数据来自 4 个 review 接口
const result = await page.evaluate(async () => {
  const call = async (path, init = {}) => {
    const res = await fetch(path, { credentials: 'include', ...init })
    const text = await res.text()
    try {
      return { status: res.status, json: JSON.parse(text) }
    } catch {
      return { status: res.status, text: text.slice(0, 200) }
    }
  }
  const post = (path, body) =>
    call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  const city = await call('/merchant/portal/common/cityshop?pageSource=portalFrameV2')
  const shops = city.json?.data?.cityShops?.flatMap((c) => c.shopDTOList ?? []) ?? []
  const current = shops.find((s) => s.shopIdStr === city.json?.data?.currentShopIdStr) ?? shops[0]
  const shopId = Number(current?.shopIdStr)

  const [overview, recent, list, rank] = await Promise.all([
    post('/gateway/merchant/review/overview', { platform: 1, shopIds: [shopId] }),
    post('/gateway/merchant/review/recentStats', { platform: 1, dateScope: 2, shopIds: [shopId] }),
    post('/gateway/merchant/review/list', {
      platform: 1,
      shopIds: [shopId],
      startTime: Date.now() - 30 * 24 * 3600 * 1000,
      endTime: Date.now() - 1,
      aiReply: false,
      pageNo: 1,
      pageSize: 10,
    }),
    call(
      `/comment/shoprank/shopranklist?beginDate=${new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)}&endDate=${new Date().toISOString().slice(0, 10)}&pageNo=1&pageSize=20&cityId=0`,
    ),
  ])

  return {
    shop: { name: current?.shopName, shopIdStr: current?.shopIdStr, mtShopId: current?.mtShopId },
    overview: overview.json,
    recent: recent.json,
    list: { totalSize: list.json?.data?.totalSize, first: list.json?.data?.reviewDetails?.[0] },
    rank: rank.json?.msg?.records?.find((r) => String(r.shopId) === String(current?.shopIdStr) || r.shopName === current?.shopName),
  }
})

console.log(JSON.stringify(result, null, 1).slice(0, 4000))
await browser.close()
