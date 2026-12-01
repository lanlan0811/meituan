import fs from 'node:fs'
import path from 'node:path'
import { chromium, type BrowserContext, type Page } from 'playwright-core'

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

    if (this.options.cdpUrl) {
      const browser = await chromium.connectOverCDP(this.options.cdpUrl)
      this.context = browser.contexts()[0] ?? (await browser.newContext())
      this.connectedViaCdp = true
      return this.context
    }

    const profileDir = path.join(this.options.userDataDir, 'chromium-profile')
    // profile 是首选（连设备指纹一起保留）；只有 profile 不存在时才用 storageState 兜底恢复
    const freshProfile = !fs.existsSync(profileDir)
    const storageState =
      freshProfile && this.options.storageStatePath && fs.existsSync(this.options.storageStatePath)
        ? this.options.storageStatePath
        : undefined

    this.context = await chromium.launchPersistentContext(profileDir, {
      channel: this.options.channel,
      headless: this.options.headless,
      viewport: { width: 1280, height: 820 },
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      args: ['--disable-blink-features=AutomationControlled'],
      ...(storageState ? { storageState } : {}),
    })
    return this.context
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
