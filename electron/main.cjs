const { app, BrowserWindow, Menu, Tray, nativeImage, nativeTheme, protocol, net, screen, shell, ipcMain } = require('electron')
const { execFileSync, spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const isDev = process.argv.includes('--dev')
const DEV_URL = 'http://localhost:5173'
const RENDERER_DIR = path.join(__dirname, '..', 'dist')
const APP_ORIGIN = 'app://local'

/**
 * 启动跟踪：`DESKTOP_TRACE=1` 时把启动关键节点写进 `%TEMP%\dental-ops-start.log`。
 * 打包后如果窗口没出现，先看这个文件能定位到「进程没起来 / 单实例锁没拿到 / ready 前崩了」。
 */
const TRACE_FILE = path.join(process.env.TEMP ?? os.tmpdir(), 'dental-ops-start.log')
function trace(message) {
  if (process.env.DESKTOP_TRACE !== '1') return
  try {
    fs.appendFileSync(TRACE_FILE, `${new Date().toISOString()} ${message}\n`)
  } catch {
    // 跟踪失败不影响启动
  }
}
trace(`boot argv=${JSON.stringify(process.argv)} isPackaged=${app.isPackaged} execPath=${process.execPath}`)

/**
 * 数据目录 / 日志目录：与 `server/src/config.ts` 的默认规则一致。
 * 真实通道用 `%LOCALAPPDATA%\dental-ops`（后端也是这个目录），所以桌面端与后端天然对齐。
 */
const DATA_DIR =
  process.env.DATA_DIR ||
  path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'dental-ops')
const LOG_DIR = path.join(DATA_DIR, 'logs')
const DESKTOP_LOG = path.join(LOG_DIR, `desktop-${new Date().toISOString().slice(0, 10)}.log`)

/**
 * 主进程日志：后端自己的日志写 `server-*.log`，这里记启动/退出/后端 stdout 与 stderr。
 * 交付后甲方报障，让 ta 打开日志目录把这两个文件发回来即可。
 */
function logMain(level, message, extra) {
  let suffix = ''
  if (extra !== undefined) {
    try {
      suffix = ` ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`
    } catch {
      suffix = ` ${String(extra)}`
    }
  }
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${message}${suffix}\n`
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true })
    fs.appendFileSync(DESKTOP_LOG, line)
  } catch {
    // 日志写不进去不能影响启动
  }
  if (level === 'error') console.error('[dental-ops]', line.trimEnd())
}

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

/* ---------------- 后端进程（打包后随桌面端启动） ---------------- */

let backendProcess = null
let backendRestarts = 0
let backendStopping = false

function backendEntry() {
  return path.join(process.resourcesPath, 'server', 'dist', 'index.js')
}

/** 打包后自动拉起后端；开发态要显式 `DESKTOP_SPAWN_SERVER=1` 才拉（否则用 pnpm api 调试） */
function shouldSpawnBackend() {
  return app.isPackaged || process.env.DESKTOP_SPAWN_SERVER === '1'
}

function startBackend() {
  if (!shouldSpawnBackend()) {
    logMain('info', '开发模式不自动启动后端（请单独 pnpm api / pnpm api:real）')
    return
  }
  const entry = backendEntry()
  if (!fs.existsSync(entry)) {
    logMain('error', '后端入口缺失', { entry })
    return
  }

  const env = {
    ...process.env,
    // 用 Electron 自带的 Node 跑后端：客户端机器不需要另外装 Node
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    PORT: process.env.PORT || '8787',
    DATA_DIR,
    DATA_SOURCE: process.env.DATA_SOURCE || 'merchant-web',
    // 后端靠它判断主进程是否还在：主进程被强杀时后端自行退出，避免孤儿进程占端口
    PARENT_PID: String(process.pid),
    MERCHANT_SELECTORS_FILE: path.join(process.resourcesPath, 'server', 'dist', 'merchant', 'selectors.json'),
    WRITE_ENDPOINTS_FILE: path.join(process.resourcesPath, 'server', 'dist', 'merchant', 'write-endpoints.json'),
    // playwright-core 没打进 bundle（CJS + __dirname），按绝对路径加载
    PLAYWRIGHT_CORE_PATH: path.join(process.resourcesPath, 'server', 'dist', 'playwright-core'),
  }

  logMain('info', '启动后端', { entry, dataSource: env.DATA_SOURCE, dataDir: DATA_DIR })
  const child = spawn(process.execPath, [entry], {
    cwd: path.dirname(entry),
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  backendProcess = child

  child.stdout.on('data', (chunk) => {
    try {
      fs.appendFileSync(DESKTOP_LOG, `[server] ${chunk}`)
    } catch {
      // 日志写失败忽略
    }
  })
  child.stderr.on('data', (chunk) => {
    try {
      fs.appendFileSync(DESKTOP_LOG, `[server:err] ${chunk}`)
    } catch {
      // 日志写失败忽略
    }
  })
  child.on('exit', (code, signal) => {
    backendProcess = null
    logMain(code === 0 ? 'info' : 'error', '后端退出', { code, signal })
    // 崩溃自动重启（最多 3 次），避免用户看到「数据服务未启动」却无动作
    if (!quitting && !backendStopping && backendRestarts < 3) {
      backendRestarts += 1
      logMain('warn', '重启后端', { attempt: backendRestarts })
      setTimeout(() => startBackend(), 1_500 * backendRestarts)
    }
  })
}

function stopBackend() {
  const child = backendProcess
  if (!child) return
  backendStopping = true
  backendProcess = null
  logMain('info', '关闭后端', { pid: child.pid })
  try {
    child.kill()
  } catch {
    // 已经退出
  }
  // Windows 下偶发子进程不退：兜底 taskkill（只针对这棵进程树）
  setTimeout(() => {
    try {
      execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
    } catch {
      // 已经没了
    }
  }, 2_000)
}

async function waitForBackend(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout(1_500) })
      if (response.ok) {
        const body = await response.json().catch(() => ({}))
        logMain('info', '后端就绪', { dataSource: body.dataSource })
        return true
      }
    } catch {
      // 还没起来，继续等
    }
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  logMain('warn', '等待后端超时', { timeoutMs })
  return false
}

/* ---------------- 开机自启 ---------------- */

function autoStartEnabled() {
  try {
    return Boolean(app.getLoginItemSettings().openAtLogin)
  } catch {
    return false
  }
}

function setAutoStart(enabled) {
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.execPath,
      args: app.isPackaged ? [] : [path.join(__dirname, '..')],
    })
    logMain('info', '开机自启', { enabled })
  } catch (error) {
    logMain('error', '设置开机自启失败', { message: String(error) })
  }
}

/** 打包后首次启动默认开启开机自启；之后以托盘开关为准（用标记文件记住「初始化过哪条 exe」） */
function ensureAutoStartDefault() {
  if (!app.isPackaged) return
  const marker = path.join(DATA_DIR, '.autostart-path')
  let previous = ''
  try {
    previous = fs.readFileSync(marker, 'utf8').trim()
  } catch {
    // 第一次运行
  }
  // 同一条 exe 只初始化一次：用户后来在托盘里关掉，就尊重他的选择；
  // 换了安装路径（比如先跑 win-unpacked 再装到 Program Files）则重新指过去。
  if (previous === process.execPath) return
  setAutoStart(true)
  try {
    fs.writeFileSync(marker, process.execPath)
  } catch {
    // 写不了就下次再试
  }
}

/** 渲染层「诊断」入口用：打开日志/数据目录、读写开机自启 */
function registerDiagnosticsBridge() {
  ipcMain.handle('app:paths', () => ({ dataDir: DATA_DIR, logDir: LOG_DIR }))
  ipcMain.handle('app:open-logs', () => shell.openPath(LOG_DIR))
  ipcMain.handle('app:open-data', () => shell.openPath(DATA_DIR))
  ipcMain.handle('app:autostart', (_event, enabled) => {
    if (typeof enabled === 'boolean') setAutoStart(enabled)
    return autoStartEnabled()
  })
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

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    {
      label: '打开主界面',
      click: () => {
        if (!mainWindow) return
        mainWindow.show()
        mainWindow.focus()
      },
    },
    {
      label: '诊断',
      submenu: [
        { label: '打开日志目录', click: () => void shell.openPath(LOG_DIR) },
        { label: '打开数据目录', click: () => void shell.openPath(DATA_DIR) },
        { type: 'separator' },
        {
          label: '开机自启',
          type: 'checkbox',
          checked: autoStartEnabled(),
          click: (item) => {
            setAutoStart(item.checked)
            tray?.setContextMenu(buildTrayMenu())
          },
        },
      ],
    },
    { type: 'separator' },
    {
      label: '退出（会断开会话保活）',
      click: () => {
        quitting = true
        app.quit()
      },
    },
  ])
}

function createTray() {
  tray = new Tray(trayImage())
  tray.setToolTip('管理系统')
  tray.setContextMenu(buildTrayMenu())
  tray.on('double-click', () => {
    if (!mainWindow) return
    mainWindow.show()
    mainWindow.focus()
  })

  // 系统切换深/浅主题时换图标，否则图标会和任务栏同色而"消失"
  watchTrayTheme()
}

// Windows 10+ 单实例运行
const gotSingleInstanceLock = app.requestSingleInstanceLock()
trace(`singleInstanceLock=${gotSingleInstanceLock}`)
if (!gotSingleInstanceLock) {
  trace('exit: 未拿到单实例锁')
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(async () => {
    trace('whenReady')
    app.setAppUserModelId('com.dental.ops')
    logMain('info', '桌面端启动', {
      version: app.getVersion(),
      packaged: app.isPackaged,
      electron: process.versions.electron,
    })
    registerAppProtocol()
    registerApiTokenBridge()
    registerDiagnosticsBridge()
    startBackend()
    createWindow()
    // 后端通常 2–8s 起来（真实通道要校验登录态）：就绪后通知渲染层自动重连，不用用户点重试
    if (shouldSpawnBackend()) {
      void waitForBackend().then((ready) => {
        if (ready && mainWindow) mainWindow.webContents.send('app:api-ready')
      })
    }
    createTray()
    ensureAutoStartDefault()
    trace('启动完成')
  })

  app.on('before-quit', () => {
    quitting = true
    stopBackend()
  })

  app.on('window-all-closed', () => {
    // 有托盘时关窗只是隐藏，这里不退出；真正退出走托盘菜单
    if (!tray) app.quit()
  })
}
