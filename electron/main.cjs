const { app, BrowserWindow, Menu, Tray, nativeImage, nativeTheme, protocol, net, screen, shell, ipcMain } = require('electron')
const { execFileSync } = require('node:child_process')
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

/** 图标目录：由 `pnpm icons` 从 SVG 生成（scripts/build-icons.mjs） */
const ICON_DIR = path.join(__dirname, '..', 'build')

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

/** 后端地址：与 `src/data/client.ts` 的默认值一致；后端换端口时用 API_BASE_URL 覆盖 */
const API_BASE = (process.env.API_BASE_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '')

/**
 * 令牌兜底目录：只在后端没起来（`/api/health` 连不上）时用。
 * 顺序与 `server/src/config.ts` 的数据目录规则一致：显式 DATA_DIR → 真实通道 → mock 通道。
 */
function tokenFileCandidates() {
  const list = []
  if (process.env.API_TOKEN_FILE) list.push(process.env.API_TOKEN_FILE)
  if (process.env.DATA_DIR) list.push(path.join(process.env.DATA_DIR, 'api-token'))
  const base = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local')
  list.push(path.join(base, 'dental-ops', 'api-token'))
  list.push(path.join(base, 'dental-ops', 'mock', 'api-token'))
  return list
}

/**
 * 读本地 API 令牌：渲染层每次请求都要带上它，否则后端会 401。
 *
 * 以「正在运行的后端」为准：`/api/health` 是免令牌探针，它返回的 `dbPath` 就是后端
 * 实际用的数据目录，令牌文件 `api-token` 与 `app.db` 同目录。
 * 不能按目录猜：mock（`dental-ops/mock`）与真实通道（`dental-ops`）各有各的令牌，
 * 桌面端写死根目录、后端却跑 mock 时，所有接口都会 401（2026-12-03 的登录页故障）。
 */
async function readApiToken() {
  const fromEnv = process.env.API_TOKEN?.trim()
  if (fromEnv) return fromEnv

  const fromHealth = await readTokenFromHealth()
  if (fromHealth) return fromHealth

  for (const file of tokenFileCandidates()) {
    try {
      const token = fs.readFileSync(file, 'utf8').trim()
      if (token) return token
    } catch {
      // 下一个候选
    }
  }
  return ''
}

async function readTokenFromHealth() {
  try {
    const response = await fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout(1500) })
    if (!response.ok) return ''
    const health = await response.json()
    if (!health || typeof health.dbPath !== 'string') return ''
    // dbPath 形如 <dataDir>/app.db
    return fs.readFileSync(path.join(path.dirname(health.dbPath), 'api-token'), 'utf8').trim()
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
    icon: path.join(ICON_DIR, 'icon.ico'),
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

/**
 * 任务栏是深色还是浅色。
 *
 * 不能用 nativeTheme.shouldUseDarkColors —— 它对应的是 AppsUseLightTheme（应用主题），
 * 而任务栏/开始菜单的颜色由 SystemUsesLightTheme 单独控制，两者可以不一样。
 * 本机实测就是「应用浅色 + 任务栏深色」：只看应用主题会选到深色图标，在深色任务栏上几乎看不见。
 */
function taskbarIsDark() {
  if (process.platform !== 'win32') return nativeTheme.shouldUseDarkColors
  try {
    const out = execFileSync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', '/v', 'SystemUsesLightTheme'],
      { encoding: 'utf8', windowsHide: true },
    )
    const match = out.match(/SystemUsesLightTheme\s+REG_DWORD\s+0x([0-9a-f]+)/i)
    if (match) return Number.parseInt(match[1], 16) === 0
  } catch {
    // 读不到注册表就按应用主题猜
  }
  return nativeTheme.shouldUseDarkColors
}

/** 托盘图标：透明底的字母 M，深浅两套由 `pnpm icons` 从同一份 SVG 生成
 *  （scripts/build-icons.mjs，16px 与 @2x 各一张，避免高 DPI 下被拉伸发虚）。 */
let trayIsDark = false

function trayImage() {
  trayIsDark = taskbarIsDark()
  const file = trayIsDark ? 'tray-for-dark.png' : 'tray-for-light.png'
  const image = nativeImage.createFromPath(path.join(ICON_DIR, file))
  if (image.isEmpty()) {
    console.warn(`[dental-ops] 托盘图标缺失：${file}。先跑 pnpm icons 生成 build/ 下的图标`)
  }
  return image
}

/** 主题切换时换图标：nativeTheme 只覆盖应用主题，任务栏主题改了不一定触发，所以再轮询兜底 */
function watchTrayTheme() {
  const refresh = () => {
    if (!tray || tray.isDestroyed()) return
    const want = taskbarIsDark()
    if (want === trayIsDark) return
    trayIsDark = want
    tray.setImage(trayImage())
  }
  nativeTheme.on('updated', refresh)
  const timer = setInterval(refresh, 30_000)
  timer.unref?.()
  return () => clearInterval(timer)
}

function createTray() {
  tray = new Tray(trayImage())
  tray.setToolTip('管理系统')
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

  // 系统切换深/浅主题时换图标，否则图标会和任务栏同色而"消失"
  watchTrayTheme()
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
