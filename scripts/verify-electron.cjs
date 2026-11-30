// Electron 端验收：跑真实 electron/main.cjs，用 app:// 协议依次打开 5 个路由，
// 检查渲染结果 + preload 桥 + 外壳布局，并把每个路由截图存下来。
// 用法：
//   pnpm verify:desktop          （先 pnpm build）
// 注意：Windows 上如果环境里设了 ELECTRON_RUN_AS_NODE=1，要先清掉，否则 Electron 会当 Node 跑。
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const ROUTES = ['overview', 'stores', 'schedule', 'reviews', 'products']
const OUT_DIR = path.join(process.cwd(), 'artifacts', 'desktop')

const report = { checks: [], screenshots: [], errors: [] }
const check = (name, ok, detail = '') => {
  report.checks.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`)
}

async function verify(win) {
  await new Promise((r) => setTimeout(r, 1200))

  const info = await win.webContents.executeJavaScript(`(() => ({
    href: location.href,
    title: document.title,
    kpis: document.querySelectorAll('.ms-kpi').length,
    rows: document.querySelectorAll('.ms-table tbody tr').length,
    desktop: window.desktop ?? null,
    shell: document.querySelector('.ms-app') ? getComputedStyle(document.querySelector('.ms-app')).gridTemplateColumns : '',
  }))()`)

  check('通过 app:// 协议加载', info.href.startsWith('app://local/index.html'), info.href)
  check('窗口标题正确', info.title.includes('管理系统'), info.title)
  check('preload 暴露 desktop 桥', info.desktop && info.desktop.isDesktop === true, JSON.stringify(info.desktop))
  check('React 渲染出 4 个 KPI / 5 行门店', info.kpis === 4 && info.rows === 5, `kpi=${info.kpis} rows=${info.rows}`)
  check('外壳是双列布局', info.shell.split(' ').length === 2, info.shell)

  fs.mkdirSync(OUT_DIR, { recursive: true })
  for (const route of ROUTES) {
    await win.webContents.executeJavaScript(`location.hash = '#/${route}'`)
    await new Promise((r) => setTimeout(r, 900))
    const current = await win.webContents.executeJavaScript(
      `location.hash + '|' + document.querySelector('.ms-title').textContent`,
    )
    const image = await win.webContents.capturePage()
    const file = path.join(OUT_DIR, `${route}.png`)
    fs.writeFileSync(file, image.toPNG())
    report.screenshots.push({ route, file, size: image.getSize() })
    check(`${route} 路由渲染`, image.getSize().width > 1200 && current.startsWith(`#/${route}`), current)
  }

  check('渲染进程没有崩溃/加载失败', report.errors.length === 0, report.errors.join(' | '))
  fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 1))
  const ok = report.checks.every((c) => c.ok)
  console.log(`\nElectron 汇总: ${report.checks.filter((c) => c.ok).length}/${report.checks.length} 通过，截图在 artifacts/desktop/`)
  app.exit(ok ? 0 : 1)
}

app.on('browser-window-created', (_event, win) => {
  win.webContents.on('render-process-gone', (_e, details) => report.errors.push('render-process-gone: ' + details.reason))
  win.webContents.on('did-fail-load', (_e, code, desc) => report.errors.push(`did-fail-load ${code} ${desc}`))
  win.webContents.once('did-finish-load', () => {
    verify(win).catch((error) => {
      report.errors.push(String(error))
      console.error('Electron 验收异常:', error)
      app.exit(1)
    })
  })
})

require('../electron/main.cjs')
