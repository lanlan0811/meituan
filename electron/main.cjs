const { app, BrowserWindow, Menu, Tray, nativeImage, protocol, net, screen, shell, ipcMain } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const isDev = process.argv.includes('--dev')
const DEV_URL = 'http://localhost:5173'
const RENDERER_DIR = path.join(__dirname, '..', 'dist')
const APP_ORIGIN = 'app://local'

/** 理想窗口尺寸（1440×900 是设计稿基准），最小尺寸是不能压过它太多的可用下限 */
const PREFERRED_SIZE = { width: 1440, height: 900 }
const MIN_SIZE = { width: 1180, height: 720 }

/**
 * 按主屏工作区裁剪窗口尺寸：
 * 1366×768 这类小屏上 1440×900 会跑到屏幕外（右侧/底部内容永远够不着，也没有滚动条能救），
 * 所以宽高与最小宽高都取「工作区」和设计尺寸的较小值。
 */
function fitToWorkArea() {
  const { workAreaSize } = screen.getPrimaryDisplay()
  const width = Math.min(PREFERRED_SIZE.width, workAreaSize.width)
  const height = Math.min(PREFERRED_SIZE.height, workAreaSize.height)
  return {
    width,
    height,
    minWidth: Math.min(MIN_SIZE.width, width),
    minHeight: Math.min(MIN_SIZE.height, height),
  }
}

/**
 * 后端数据目录，必须和 `server/src/config.ts` 的 defaultDataDir 一致：
 * 真实通道（merchant-web）用 `dental-ops/` 根目录，mock 用 `dental-ops/mock`。
 * 桌面端只服务真实通道，所以这里取根目录；DATA_DIR 可覆盖。
 */
function serverDataDir() {
  if (process.env.DATA_DIR) return process.env.DATA_DIR
  const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local')
  return path.join(base, 'dental-ops')
}

/** 读本地 API 令牌：渲染层每次请求都要带上它，否则后端会 401 */
function readApiToken() {
  try {
    return fs.readFileSync(path.join(serverDataDir(), 'api-token'), 'utf8').trim()
  } catch {
    return ''
  }
}

/** 挂 IPC：preload 里 `desktop.apiToken()` 用它取令牌（不经过 localStorage / URL） */
function registerApiTokenBridge() {
  ipcMain.handle('api:token', () => readApiToken())
}

// 渲染层用自定义协议 app://local/... 加载，而不是 file://：
// Vite 构建产物是 ES module + 相对资源，file:// 下 origin 为 null，Chromium 会按 CORS
// 直接拦掉脚本，桌面端表现为白屏。自定义协议有正常 origin，模块、localStorage、
// fetch 都能用，也能继续用 HashRouter 做深链接。
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
])

/** @type {BrowserWindow | null} */
let mainWindow = null
/** @type {Tray | null} */
let tray = null
/** 真正退出（托盘菜单/退出事件）时才允许关窗 */
let quitting = false

function registerAppProtocol() {
  protocol.handle('app', (request) => {
    const url = new URL(request.url)
    if (url.host !== 'local') {
      return new Response('Not Found', { status: 404 })
    }

    const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)
    const filePath = path.normalize(path.join(RENDERER_DIR, relative))

    // 目录穿越保护：只允许读 dist 里的文件
    if (filePath !== RENDERER_DIR && !filePath.startsWith(RENDERER_DIR + path.sep)) {
      return new Response('Forbidden', { status: 403 })
    }

    return net.fetch(pathToFileURL(filePath).toString())
  })
}

function createWindow() {
  mainWindow = new BrowserWindow({
    ...fitToWorkArea(),
    backgroundColor: '#fafafa',
    title: '管理系统',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  // 管理系统是单窗口工具：不显示默认菜单栏，避免 Alt 误触
  mainWindow.setMenuBarVisibility(false)
  mainWindow.once('ready-to-show', () => mainWindow?.show())

  // 关窗 = 收进托盘：后台继续跑，登录态与会话保活不断
  mainWindow.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    mainWindow?.hide()
  })

  if (isDev) {
    mainWindow.loadURL(DEV_URL)
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    mainWindow.loadURL(`${APP_ORIGIN}/index.html`)
  }

  // 外链走系统浏览器，不在应用内开新窗口
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
}

/** 托盘图标：16×16 的黑白标记，用位图生成，免打包额外资源 */
function createTray() {
  const size = 16
  const buffer = Buffer.alloc(size * size * 4)
  for (let y = 2; y < 14; y += 1) {
    for (let x = 3; x < 13; x += 1) {
      const i = (y * size + x) * 4
      const bar = (x === 3 || x === 7 || x === 12) && y > 4
      if (!bar) continue
      buffer[i] = 24 // B
      buffer[i + 1] = 24 // G
      buffer[i + 2] = 24 // R
      buffer[i + 3] = 255 // A
    }
  }
  const icon = nativeImage.createFromBitmap(buffer, { width: size, height: size })

  tray = new Tray(icon)
  tray.setToolTip('管理系统 · 美团口腔 5 店')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: '打开主界面',
        click: () => {
          if (!mainWindow) return
          mainWindow.show()
          mainWindow.focus()
        },
      },
      { type: 'separator' },
      {
        label: '退出（会断开会话保活）',
        click: () => {
          quitting = true
          app.quit()
        },
      },
    ]),
  )
  tray.on('double-click', () => {
    if (!mainWindow) return
    mainWindow.show()
    mainWindow.focus()
  })
}

// Windows 10+ 单实例运行
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(() => {
    app.setAppUserModelId('com.dental.ops')
    registerAppProtocol()
    registerApiTokenBridge()
    createWindow()
    createTray()
  })

  app.on('before-quit', () => {
    quitting = true
  })

  app.on('window-all-closed', () => {
    // 有托盘时关窗只是隐藏，这里不退出；真正退出走托盘菜单
    if (!tray) app.quit()
  })
}
