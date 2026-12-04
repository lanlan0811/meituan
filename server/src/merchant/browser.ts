import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import type { BrowserContext, Page } from 'playwright-core'
import { ApiError } from '../api-error'

/**
 * playwright-core 走「运行时 require」，不静态 import。
 *
 * 原因：它内部是 CJS，打包成单文件 ESM 时 `__dirname` 会丢（报
 * "__dirname is not defined in ES module scope"）。所以打包时把它 external 出去，
 * 随包放到 `<resources>/server/dist/playwright-core`，由桌面端用
 * PLAYWRIGHT_CORE_PATH 指定绝对路径；开发态不设变量，按普通 node_modules 解析。
 */
const nodeRequire = createRequire(import.meta.url)

type PlaywrightModule = typeof import('playwright-core')

function loadPlaywright(): PlaywrightModule {
  const override = process.env.PLAYWRIGHT_CORE_PATH?.trim()
  if (override) return nodeRequire(override) as PlaywrightModule
  return nodeRequire('playwright-core') as PlaywrightModule
}

const { chromium } = loadPlaywright()

export interface BrowserOptions {
  userDataDir: string
  headless: boolean
  channel: string
  /** storageState 备份（profile 丢失时用来自动恢复登录态） */
  storageStatePath?: string
  /** 已有带调试端口的浏览器：直接连上去（不自己启动） */
  cdpUrl?: string
}

/**
 * 常驻浏览器：一个持久化 profile，登录态、Cookie、localStorage、设备指纹都在里面。
 * 进程不退出就不关；关掉再开也能从 profile 恢复（这是「重启免登录」的关键之一）。
 *
 * 传了 cdpUrl 时改为 attach 到一个已经开着的 Edge（`--remote-debugging-port=9222`），
 * 适合联调：登录、切店都由人完成，后端只复用会话调 API。
 */
export class MerchantBrowser {
  private context?: BrowserContext
  private connectedViaCdp = false
  private readonly options: BrowserOptions

  constructor(options: BrowserOptions) {
    this.options = options
  }

  async ensure(): Promise<BrowserContext> {
    if (this.context) return this.context

    const cdpUrl = this.options.cdpUrl ?? (await detectDebugPort())
    if (cdpUrl) {
      try {
        const browser = await chromium.connectOverCDP(cdpUrl)
        this.context = browser.contexts()[0] ?? (await browser.newContext())
        this.connectedViaCdp = true
        return this.context
      } catch (error) {
        throw launchError(error, `连接调试端口 ${cdpUrl} 失败`)
      }
    }

    const profileDir = path.join(this.options.userDataDir, 'chromium-profile')
    // profile 是首选（连设备指纹一起保留）；只有 profile 不存在时才用 storageState 兜底恢复
    const freshProfile = !fs.existsSync(profileDir)
    const storageState =
      freshProfile && this.options.storageStatePath && fs.existsSync(this.options.storageStatePath)
        ? this.options.storageStatePath
        : undefined

    try {
      this.context = await chromium.launchPersistentContext(profileDir, {
        channel: this.options.channel,
        headless: this.options.headless,
        viewport: { width: 1280, height: 820 },
        locale: 'zh-CN',
        timezoneId: 'Asia/Shanghai',
        args: ['--disable-blink-features=AutomationControlled'],
        ...(storageState ? { storageState } : {}),
      })
      // profile 里的会话 Cookie 可能随浏览器关闭丢失；每次启动都补一次 storageState 里的 Cookie
      await this.restoreCookies(this.context)
    } catch (error) {
      throw launchError(error, '经营宝浏览器启动失败')
    }
    return this.context
  }

  /** 把上次登录备份的 Cookie 合并回 profile（同名同域会被覆盖为备份值） */
  private async restoreCookies(context: BrowserContext): Promise<void> {
    const file = this.options.storageStatePath
    if (!file || !shouldRestoreCookies(file)) return
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as {
        cookies?: Array<{
          name: string
          value: string
          domain: string
          path: string
          expires?: number
          httpOnly?: boolean
          secure?: boolean
          sameSite?: 'Strict' | 'Lax' | 'None'
        }>
      }
      if (!saved.cookies?.length) return
      await context.addCookies(saved.cookies)
    } catch {
      // 备份文件损坏不影响启动
    }
  }

  async page(): Promise<Page> {
    const context = await this.ensure()
    const pages = context.pages()
    const portal = pages.find((item) => item.url().includes('merchant-platform'))
    return portal ?? pages[0] ?? (await context.newPage())
  }

  async storageState(): Promise<Awaited<ReturnType<BrowserContext['storageState']>>> {
    const context = await this.ensure()
    return context.storageState()
  }

  async close(): Promise<void> {
    // attach 模式下不要关掉用户正在用的浏览器，只断开连接
    if (this.connectedViaCdp) {
      this.context = undefined
      this.connectedViaCdp = false
      return
    }
    await this.context?.close()
    this.context = undefined
  }
}

const DEFAULT_CDP_URL = 'http://127.0.0.1:9222'

/**
 * 是否允许用备份 Cookie 恢复登录态。
 * 用户手动退出后会写 accounts/logged-out 标记，此时必须保持未登录，否则退出等于没退。
 */
export function shouldRestoreCookies(storageStatePath: string, exists = fs.existsSync): boolean {
  if (!storageStatePath) return false
  if (!exists(storageStatePath)) return false
  const marker = path.join(path.dirname(storageStatePath), 'logged-out')
  return !exists(marker)
}

/** 没有显式配 MERCHANT_CDP_URL 时，自动复用本机 9222 调试端口（比如用户在用的登录窗口） */
async function detectDebugPort(): Promise<string | undefined> {
  if (process.env.MERCHANT_CDP_AUTODETECT === '0') return undefined
  try {
    const response = await fetch(`${DEFAULT_CDP_URL}/json/version`, { signal: AbortSignal.timeout(800) })
    if (response.ok) return DEFAULT_CDP_URL
  } catch {
    // 没有调试端口就走自己启动浏览器的老路
  }
  return undefined
}

function launchError(error: unknown, prefix: string): ApiError {
  const message = error instanceof Error ? error.message : String(error)
  const firstLine = message
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean) ?? ''
  if (
    /Process failed to launch|user data directory|SingletonLock|profile|has been closed|Target page/i.test(
      message,
    )
  ) {
    return new ApiError(
      'PROFILE_LOCKED',
      '经营宝登录浏览器被占用：请先关闭正在使用该登录配置的 Edge 窗口，或设置 MERCHANT_CDP_URL=http://127.0.0.1:9222 复用已登录窗口后重试',
    )
  }
  return new ApiError('UPSTREAM_FAILED', `${prefix}：${firstLine.slice(0, 160)}`)
}

export async function firstVisible(page: Page, selectors: string[], timeoutMs = 1500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    for (const selector of selectors) {
      const locator = page.locator(selector).first()
      if ((await locator.count()) > 0 && (await locator.isVisible().catch(() => false))) return true
    }
    await page.waitForTimeout(120)
  }
  return false
}

export async function clickAny(page: Page, selectors: string[]): Promise<boolean> {
  for (const selector of selectors) {
    const locator = page.locator(selector).first()
    if ((await locator.count()) > 0 && (await locator.isVisible().catch(() => false))) {
      await locator.click().catch(() => {})
      return true
    }
  }
  return false
}
