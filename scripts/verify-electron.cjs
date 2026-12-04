// Electron 端验收：跑真实 electron/main.cjs，用 app:// 协议进入应用，
// 校验跨域访问本机 API、登录页/主界面、5 个路由，并截图到 artifacts/desktop。
// 用法：pnpm verify:desktop（会先 build，并自动拉起后端 API）
const { app } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const ROUTES = ['overview', 'stores', 'reviews', 'products']
const ROUTE_TITLES = {
  overview: '运营总览',
  stores: '门店管理',
  reviews: '评价管理',
  products: '团购商品',
}
const OUT_DIR = path.join(process.cwd(), 'artifacts', 'desktop')
const API = 'http://127.0.0.1:8787'

const report = { checks: [], screenshots: [], errors: [] }
const check = (name, ok, detail = '') => {
  report.checks.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`)
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function verify(win) {
  await wait(1500)

  const state = await win.webContents.executeJavaScript(`(() => ({
    href: location.href,
    title: document.title,
    login: !!document.querySelector('.login'),
    kpis: document.querySelectorAll('.ms-kpi').length,
    // 只取可结构化克隆的字段：desktop 桥上有函数（apiToken），整个对象传回来会报
    // "An object could not be cloned."
    desktop: window.desktop
      ? {
          isDesktop: window.desktop.isDesktop,
          platform: window.desktop.platform,
          electronVersion: window.desktop.electronVersion,
          appVersion: window.desktop.appVersion,
          hasApiToken: typeof window.desktop.apiToken === 'function',
        }
      : null,
    shell: document.querySelector('.ms-app') ? getComputedStyle(document.querySelector('.ms-app')).gridTemplateColumns : '',
  }))()`)

  check('通过 app:// 协议加载', state.href.startsWith('app://local/index.html'), state.href)
  check('窗口标题正确', state.title.includes('管理系统'), state.title)
  check('preload 暴露 desktop 桥', state.desktop && state.desktop.isDesktop === true, JSON.stringify(state.desktop))
  check('渲染层能取到本地 API 令牌', state.desktop?.hasApiToken === true, String(state.desktop?.hasApiToken))

  // app:// 的页面能跨域访问 127.0.0.1:8787（CORS 白名单里包含 app://local）
  const health = await win.webContents.executeJavaScript(
    `fetch('${API}/api/health').then((r) => r.json()).then((d) => d.dataSource).catch((e) => 'ERR:' + e.message)`,
  )
  check('渲染进程能访问本机 API', health === 'mock' || health === 'merchant-web', String(health))

  if (state.login) {
    await win.webContents.executeJavaScript(`(() => {
      const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('模拟扫码成功'))
      btn?.click()
    })()`)
    await wait(2000)
    const after = await win.webContents.executeJavaScript(`document.querySelectorAll('.ms-kpi').length`)
    check('未登录时先落登录页，模拟扫码后进入总览', after === 4, `kpi=${after}`)
  } else {
    check('已是登录态时直接进入总览', state.kpis === 4, `kpi=${state.kpis}`)
  }

  const shell = await win.webContents.executeJavaScript(
    `getComputedStyle(document.querySelector('.ms-app')).gridTemplateColumns`,
  )
  check('外壳是双列布局', shell.split(' ').length === 2, shell)

  fs.mkdirSync(OUT_DIR, { recursive: true })
  for (const route of ROUTES) {
    await win.webContents.executeJavaScript(`location.hash = '#/${route}'`)
    // 页面有加载态（PageSkeleton 没有 .ms-title）；路由切换瞬间旧页标题还在，
    // 所以必须等到标题等于该路由的标题，不能只要「有标题」就过
    const expected = ROUTE_TITLES[route]
    let state = { title: '', hash: '' }
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      state = await win.webContents.executeJavaScript(`(() => ({
        hash: location.hash,
        title: document.querySelector('.ms-title')?.textContent ?? '',
      }))()`)
      if (state.title === expected) break
      await wait(150)
    }
    const image = await win.webContents.capturePage()
    const file = path.join(OUT_DIR, `${route}.png`)
    fs.writeFileSync(file, image.toPNG())
    report.screenshots.push({ route, file, size: image.getSize() })
    const current = `${state.hash}|${state.title || '(no title)'}`
    check(
      `${route} 路由渲染`,
      image.getSize().width > 1200 && state.hash.startsWith(`#/${route}`) && state.title === expected,
      current,
    )
  }

  check('渲染进程没有崩溃/加载失败', report.errors.length === 0, report.errors.join(' | '))

  // 关窗 ≠ 退出：窗口应被收进托盘，进程继续跑（登录态/保活不断）
  win.close()
  await wait(600)
  check('关窗收进托盘（进程与页面都还在）', !win.isDestroyed() && !win.isVisible())
  win.show()
  await wait(400)
  check('可从托盘恢复窗口', win.isVisible())

  fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 1))
  const ok = report.checks.every((c) => c.ok)
  console.log(`\nElectron 汇总: ${report.checks.filter((c) => c.ok).length}/${report.checks.length} 通过，截图在 artifacts/desktop/`)
  app.exit(ok ? 0 : 1)
}

app.on('browser-window-created', (_event, win) => {
  win.webContents.on('render-process-gone', (_e, details) => report.errors.push('render-process-gone: ' + details.reason))
  win.webContents.on('did-fail-load', (_e, code, desc) => report.errors.push(`did-fail-load ${code} ${desc}`))
  // 渲染进程报错时把原文打出来，否则只看到 "Script failed to execute"
  win.webContents.on('console-message', (details) => {
    if (details.level === 'error') {
      console.log(`[renderer] ${details.message} (${details.sourceId}:${details.lineNumber})`)
    }
  })
  win.webContents.once('did-finish-load', () => {
    verify(win).catch((error) => {
      report.errors.push(String(error))
      console.error('Electron 验收异常:', error)
      app.exit(1)
    })
  })
})

require('../electron/main.cjs')
