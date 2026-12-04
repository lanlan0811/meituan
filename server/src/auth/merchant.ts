import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Frame, Page } from 'playwright-core'
import type {
  AccountInfo,
  ChallengeSubmitResult,
  LoginChallenge,
  PasswordLoginResult,
  QrChallenge,
  QrStatusResponse,
} from '../../../shared/domain'
import { ApiError } from '../api-error'
import type { AuthProvider, KeepAliveResult } from './provider'
import { MerchantBrowser } from '../merchant/browser'
import { detectLoginStage } from './login-detect'
import { isValidWechatQr } from './qr-source'

interface Selectors {
  loginUrl: string
  homeUrl: string
  loginFrameHost?: string
  wechatTab?: string[]
  wechatQr?: string[]
  qr?: string[]
  passwordTab: string[]
  accountInput: string[]
  passwordInput: string[]
  captchaInput: string[]
  captchaImage: string[]
  submit: string[]
  loggedInMarker: string[]
  loginCookieNames?: string[]
  errorText: string[]
}

const QR_TTL_MS = 180_000

function loadSelectors(): Selectors {
  // 开发态在 server/src/merchant/，esbuild 打包后被复制到 server/dist/merchant/；
  // 桌面端打包还会用 MERCHANT_SELECTORS_FILE 指到 resources 里的绝对路径。
  const candidates = [
    process.env.MERCHANT_SELECTORS_FILE?.trim(),
    path.join(import.meta.dirname, '..', 'merchant', 'selectors.json'),
    path.join(import.meta.dirname, 'merchant', 'selectors.json'),
  ].filter((item): item is string => Boolean(item))

  for (const file of candidates) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as Selectors
    } catch {
      // 下一个候选
    }
  }
  throw new Error('找不到 selectors.json：可用 MERCHANT_SELECTORS_FILE 指定绝对路径')
}

interface QrState {
  id: string
  createdAt: number
  expiresAt: number
  /** 登录页（ecom.meituan.com + epassport iframe） */
  page: Page
  /** 微信登录弹窗（open.weixin.qq.com） */
  popup?: Page
  /** 这个页面是不是为了登录临时开的（确认后可以关掉） */
  temporary?: boolean
  /** qr=微信扫码；window=在浏览器窗口里手动登录 */
  mode?: 'qr' | 'window'
}

interface ChallengeState {
  id: string
  type: 'captcha' | 'sms'
  createdAt: number
}

/**
 * 经营宝真实登录通道。
 *
 * 实测（2026-12-01）：
 * - PC 登录页是 `ecom.meituan.com/bizaccount/login.html`，登录表单在 `epassport.meituan.com` iframe；
 * - 只有「账号登录 / 验证码登录 / 微信登录」，**没有美团 App 扫码**；
 * - 微信登录会新开 `open.weixin.qq.com/connect/qrconnect` 弹窗，二维码是 `img[src*='/connect/qrcode']`。
 *
 * 因此：扫码 = 微信扫码（截图微信二维码给 UI），密码 = 在 epassport iframe 里填表。
 * 所有查找都跨 frame；登录成功以 Cookie + URL 判定，不依赖脆弱 CSS。
 */
export class MerchantAuthProvider implements AuthProvider {
  readonly kind = 'merchant-web' as const
  private readonly selectors = loadSelectors()
  private readonly qrStates = new Map<string, QrState>()
  private readonly challenges = new Map<string, ChallengeState>()
  private lastNavigateAt = 0

  constructor(
    private readonly browser: MerchantBrowser,
    private readonly opts: { loginUrl?: string; dataDir: string },
  ) {}

  private get loginUrl(): string {
    return this.opts.loginUrl ?? this.selectors.loginUrl
  }

  async page(): Promise<Page> {
    return this.browser.page()
  }

  /** 采集/保活前调用：把页面带回经营宝后台（DOM 相关流程需要）；本次会话仍有效时不再重复导航 */
  async ensureReady(): Promise<Page> {
    const page = await this.browser.page()
    const onMerchant = /^https:\/\/e\.dianping\.com\//.test(page.url())
    if (onMerchant) return page
    // 避免每次同步都导航一遍（页面可能被重定向到 biz-choice，域名仍是 ecom）
    if (Date.now() - this.lastNavigateAt < 60_000) return page
    this.lastNavigateAt = Date.now()
    await page
      .goto(this.selectors.homeUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
      .catch(() => {})
    return page
  }

  /** 会话是否仍然有效（只认登录 Cookie，不依赖页面停在哪个域名） */
  async verifySession(): Promise<boolean> {
    return this.hasLoginCookie()
  }

  async startQr(): Promise<QrChallenge> {
    const context = await this.browser.ensure()
    // 已经登录就不用再扫码：先确认 Cookie，再把页面带回后台，然后登记一个「直接确认」的状态
    const currentPage = await this.browser.page()
    if (await this.hasLoginCookie()) {
      await currentPage.goto(this.selectors.homeUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {})
      if (await this.isLoggedIn(currentPage)) {
        const id = randomUUID()
        const createdAt = Date.now()
        this.qrStates.set(id, { id, createdAt, expiresAt: createdAt + 60_000, page: currentPage, temporary: false })
        return {
          challengeId: id,
          image: '',
          expiresAt: new Date(createdAt + 60_000).toISOString(),
          hint: '已经是登录状态',
        }
      }
    }

    const page = await context.newPage()
    await page.goto(this.loginUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 })

    // 已经登录时访问登录页会被直接重定向回后台，这里再确认一次
    if (await this.isLoggedIn(page)) {
      await this.safeClose(page)
      const current = await this.browser.page()
      const createdAt = Date.now()
      const id = randomUUID()
      this.qrStates.set(id, { id, createdAt, expiresAt: createdAt + 60_000, page: current, temporary: false })
      return {
        challengeId: id,
        image: '',
        expiresAt: new Date(createdAt + 60_000).toISOString(),
        hint: '已经是登录状态',
      }
    }

    const frame = await this.waitLoginFrame(page)
    if (!frame) {
      await this.safeClose(page)
      throw new ApiError('LOGIN_PAGE_CHANGED', '没找到经营宝登录框（epassport iframe），登录页可能改版了')
    }

    // 微信登录会新开弹窗；拿不到弹窗或弹窗里的码不合法，就直接报错，绝不回退到登录页（那里是下载 App 的码）
    const popupPromise = context.waitForEvent('page', { timeout: 12_000 }).catch(() => null)
    const clicked = await this.clickInFrameRetry(frame, this.selectors.wechatTab ?? ['text=微信登录'], 12_000)
    if (!clicked) {
      await this.safeClose(page)
      throw new ApiError('LOGIN_PAGE_CHANGED', '没找到「微信登录」入口，登录页可能改版了')
    }

    const popup = (await popupPromise) ?? undefined
    if (!popup) {
      await this.safeClose(page)
      throw new ApiError(
        'QR_SOURCE_INVALID',
        '微信登录弹窗没有打开（当前可能是无界面模式）。请改用「在浏览器窗口中登录」，或设置 MERCHANT_HEADFUL=1 后重试',
      )
    }

    const captured = await this.waitWechatQr(popup, 15_000)
    if (!captured) {
      await this.safeClose(popup)
      await this.safeClose(page)
      throw new ApiError(
        'QR_SOURCE_INVALID',
        '没拿到微信登录码（只接受 open.weixin.qq.com 的登录二维码）。请改用「在浏览器窗口中登录」',
      )
    }

    const buffer = await captured.locator.screenshot({ type: 'png' })
    const createdAt = Date.now()
    const id = randomUUID()
    this.qrStates.set(id, {
      id,
      createdAt,
      expiresAt: createdAt + QR_TTL_MS,
      page,
      popup,
      temporary: true,
      mode: 'qr',
    })

    return {
      challengeId: id,
      image: `data:image/png;base64,${buffer.toString('base64')}`,
      expiresAt: new Date(createdAt + QR_TTL_MS).toISOString(),
      hint: '请用微信扫码，扫完后在手机上确认登录',
      source: 'open.weixin.qq.com',
    }
  }

  /** 打开一个可见浏览器窗口，让用户在里面完成登录（账号/短信/微信都行），后端只等登录态 */
  async openLoginWindow(): Promise<QrChallenge> {
    const context = await this.browser.ensure()
    const page = await context.newPage()
    await page.goto(this.loginUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {})
    await page.bringToFront().catch(() => {})

    const id = randomUUID()
    const createdAt = Date.now()
    this.qrStates.set(id, {
      id,
      createdAt,
      expiresAt: createdAt + 3 * 60_000,
      page,
      temporary: true,
      mode: 'window',
    })
    return {
      challengeId: id,
      image: '',
      expiresAt: new Date(createdAt + 3 * 60_000).toISOString(),
      hint: '请在打开的浏览器窗口里完成登录（账号密码 / 短信 / 微信均可），登录后会自动进入系统',
      source: 'browser-window',
    }
  }

  /** 在微信弹窗里等二维码真正加载出来，并校验来源（域名 + 路径 + 尺寸） */
  private async waitWechatQr(
    popup: Page,
    timeoutMs: number,
  ): Promise<{ locator: import('playwright-core').Locator; source: string } | null> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const host = (() => {
        try {
          return new URL(popup.url()).hostname
        } catch {
          return ''
        }
      })()
      for (const frame of popup.frames()) {
        const locator = frame.locator(this.selectors.wechatQr?.[0] ?? "img[src^='/connect/qrcode']").first()
        if ((await locator.count()) === 0) continue
        const info = await locator
          .evaluate((img) => {
            const element = img as HTMLImageElement
            const rect = element.getBoundingClientRect()
            return {
              src: element.getAttribute('src') ?? '',
              naturalWidth: element.naturalWidth,
              visible: rect.width > 0 && rect.height > 0 && element.complete,
            }
          })
          .catch(() => null)
        if (!info || !info.visible) continue
        const valid = isValidWechatQr({ host, src: info.src, naturalWidth: info.naturalWidth })
        if (valid) return { locator, source: host }
      }
      await popup.waitForTimeout(500)
    }
    return null
  }

  async pollQr(challengeId: string): Promise<QrStatusResponse> {
    const state = this.qrStates.get(challengeId)
    if (!state) return { status: 'expired', message: '二维码已过期，请刷新' }

    // 窗口登录模式：用户可能在任何页面完成登录，只要 Cookie + URL 对上就算成功
    if (state.mode === 'window') {
      if (await this.hasLoginCookie()) {
        try {
          const context = await this.browser.ensure()
          const logged = context.pages().find((page) => /e\.dianping\.com\/app\/merchant-platform/.test(page.url()))
          if (logged) {
            this.qrStates.delete(challengeId)
            await this.persistStorageState()
            const account = await this.readAccount(logged)
            await this.cleanup(state)
            await this.ensureReady().catch(() => {})
            return { status: 'confirmed', account, message: '登录成功' }
          }
        } catch {
          // 页面可能正在跳转，下一轮再试
        }
      }
      if (Date.now() > state.expiresAt) {
        this.qrStates.delete(challengeId)
        await this.cleanup(state)
        return { status: 'expired', message: '登录窗口已超时，请重新打开' }
      }
      if (state.page.isClosed()) {
        this.qrStates.delete(challengeId)
        return { status: 'failed', message: '登录窗口已关闭，请重新打开' }
      }
      return { status: 'pending', hint: '请在浏览器窗口里完成登录' }
    }

    if (await this.isLoggedIn(state.page)) {
      this.qrStates.delete(challengeId)
      await this.persistStorageState()
      const account = await this.readAccount(state.page)
      await this.cleanup(state)
      // 临时登录页关掉后，确保还留着一个在经营宝后台的页面给采集器用
      await this.ensureReady().catch(() => {})
      return { status: 'confirmed', account, message: '登录成功' }
    }

    if (Date.now() > state.expiresAt) {
      this.qrStates.delete(challengeId)
      await this.cleanup(state)
      return { status: 'expired', message: '二维码已过期，请刷新' }
    }

    const text = await this.textOf(state)
    const stage = detectLoginStage(text)
    if (stage === 'scanned') {
      return { status: 'scanned', message: '已扫码，请在手机上确认登录' }
    }
    if (stage === 'expired') {
      this.qrStates.delete(challengeId)
      await this.cleanup(state)
      return { status: 'expired', message: '二维码已过期，请刷新' }
    }
    if (stage === 'slider') {
      return { status: 'failed', message: '触发了安全验证，请改用账号密码登录' }
    }

    if (state.popup?.isClosed() && !(await this.isLoggedIn(state.page))) {
      return { status: 'failed', message: '登录窗口已关闭，请重新获取二维码' }
    }

    return { status: 'pending', hint: '等待微信扫码' }
  }

  async password(account: string, password: string): Promise<PasswordLoginResult> {
    const page = await this.browser.page()
    await page.goto(this.loginUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    const frame = (await this.waitLoginFrame(page)) ?? page.mainFrame()
    await this.clickInFrame(frame, this.selectors.passwordTab)
    await page.waitForTimeout(500)

    const accountInput = await this.pickInFrame(frame, this.selectors.accountInput)
    const passwordInput = await this.pickInFrame(frame, this.selectors.passwordInput)
    if (!accountInput || !passwordInput) {
      throw new ApiError('LOGIN_PAGE_CHANGED', '没找到账号/密码输入框，登录页可能改版了')
    }
    await accountInput.fill(account)
    await passwordInput.fill(password)
    await this.clickInFrame(frame, this.selectors.submit)

    return this.afterSubmit(page, frame)
  }

  async submitChallenge(challengeId: string, code: string): Promise<ChallengeSubmitResult> {
    const state = this.challenges.get(challengeId)
    if (!state) throw new ApiError('CHALLENGE_EXPIRED', '验证码已过期，请重新登录')
    const page = await this.browser.page()
    const frame = this.findLoginFrame(page) ?? page.mainFrame()
    const input = await this.pickInFrame(frame, this.selectors.captchaInput)
    if (!input) throw new ApiError('LOGIN_PAGE_CHANGED', '没找到验证码输入框')
    await input.fill(code)
    await this.clickInFrame(frame, this.selectors.submit)
    this.challenges.delete(challengeId)
    return this.afterSubmit(page, frame)
  }

  /** 保活：Cookie 还在就是活的；Cookie 没了才去后台试一次（避免每分钟无谓导航） */
  async keepAlive(): Promise<KeepAliveResult> {
    try {
      if (await this.hasLoginCookie()) return { ok: true }
      const page = await this.browser.page()
      await page.goto(this.selectors.homeUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
      await page.waitForTimeout(1500)
      this.lastNavigateAt = Date.now()
      if (await this.hasLoginCookie()) return { ok: true }
      return { ok: false, reason: '经营宝登录 Cookie 已失效（需要重新登录）' }
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  }

  async logout(): Promise<void> {
    const accountsDir = path.join(this.opts.dataDir, 'accounts')
    const storageFile = path.join(accountsDir, 'default.json')
    const marker = path.join(accountsDir, 'logged-out')
    fs.mkdirSync(accountsDir, { recursive: true })
    // 先落标记：即使后面清 Cookie 失败，启动时也不会再用备份把用户“顶”回登录态
    fs.writeFileSync(marker, new Date().toISOString())

    try {
      const context = await this.browser.ensure()
      await context.clearCookies()
    } catch {
      // 浏览器起不来也要允许退出（备份文件仍会删掉）
    }

    try {
      fs.rmSync(storageFile, { force: true })
    } catch {
      // 文件被占用时，上面的 logged-out 标记仍然生效
    }

    for (const state of this.qrStates.values()) await this.cleanup(state)
    this.qrStates.clear()
    this.challenges.clear()
    await this.browser.close().catch(() => {})
  }

  /* ---------------- 内部 ---------------- */

  private findLoginFrame(page: Page): Frame | undefined {
    const host = this.selectors.loginFrameHost ?? 'epassport.meituan.com'
    return page.frames().find((frame) => {
      try {
        return new URL(frame.url()).hostname === host
      } catch {
        return false
      }
    })
  }

  /** 登录 iframe 是异步加载的：轮询等待它出现，超时才认为页面改版 */
  private async waitLoginFrame(page: Page, timeoutMs = 15_000): Promise<Frame | undefined> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const frame = this.findLoginFrame(page)
      if (frame) return frame
      await page.waitForTimeout(500)
    }
    return undefined
  }

  private async clickInFrameRetry(frame: Frame, selectors: string[], timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (await this.clickInFrame(frame, selectors)) return true
      await frame.page().waitForTimeout(500)
    }
    return false
  }

  private async pickInFrame(frame: Frame, selectors: string[]) {
    for (const selector of selectors) {
      const locator = frame.locator(selector).first()
      if ((await locator.count()) > 0 && (await locator.isVisible().catch(() => false))) return locator
    }
    return null
  }

  private async clickInFrame(frame: Frame, selectors: string[]): Promise<boolean> {
    const locator = await this.pickInFrame(frame, selectors)
    if (!locator) return false
    await locator.click({ timeout: 5_000 }).catch(() => {})
    return true
  }

  private async textOf(state: QrState): Promise<string> {
    const parts: string[] = []
    for (const page of [state.popup, state.page]) {
      if (!page || page.isClosed()) continue
      for (const frame of page.frames()) {
        const text = await frame.locator('body').innerText().catch(() => '')
        if (text) parts.push(text)
      }
    }
    return parts.join('\n')
  }

  private async hasLoginCookie(): Promise<boolean> {
    try {
      const context = await this.browser.ensure()
      const cookies = await context.cookies('https://e.dianping.com')
      const names = new Set(cookies.map((cookie) => cookie.name))
      return (this.selectors.loginCookieNames ?? ['dper', 'dper2', 'edper']).some((name) => names.has(name))
    } catch {
      return false
    }
  }

  private async isLoggedIn(page: Page): Promise<boolean> {
    try {
      const url = page.url()
      // 停在账号密码/微信授权页不算登录；其余情况（含选择门店页）只要 Cookie 在就算
      if (/login\.html|epassport\.meituan\.com|\/portal\/login|\/connect\/qrcode/i.test(url)) return false
      return this.hasLoginCookie()
    } catch {
      return false
    }
  }

  private async afterSubmit(page: Page, frame: Frame): Promise<PasswordLoginResult> {
    await page.waitForTimeout(3000)

    if (await this.isLoggedIn(page)) {
      await this.persistStorageState()
      return { status: 'ok', account: await this.readAccount(page) }
    }

    const captchaVisible = (await this.pickInFrame(frame, this.selectors.captchaImage)) !== null
    if (captchaVisible) return this.captureChallenge(page, frame, 'captcha')

    const body = (await frame.locator('body').innerText().catch(() => '')).slice(0, 2000)
    if (/滑块|拖动|安全验证/.test(body)) {
      throw new ApiError('NOT_SUPPORTED', '该账号触发了滑块验证，请改用微信扫码登录')
    }
    if (/验证码/.test(body)) {
      return this.captureChallenge(page, frame, 'sms', '美团要求输入验证码，请查收短信')
    }
    if (/密码错误|账号或密码|账号不存在|登录失败/.test(body)) {
      throw new ApiError('INVALID_CREDENTIALS', '账号或密码不正确')
    }
    throw new ApiError('UPSTREAM_FAILED', '登录结果无法识别，请改用微信扫码登录')
  }

  private async captureChallenge(
    _page: Page,
    frame: Frame,
    type: 'captcha' | 'sms',
    hint?: string,
  ): Promise<LoginChallenge> {
    const id = randomUUID()
    this.challenges.set(id, { id, type, createdAt: Date.now() })
    let image: string | undefined
    if (type === 'captcha') {
      const locator = await this.pickInFrame(frame, this.selectors.captchaImage)
      if (locator) {
        const buffer = await locator.screenshot({ type: 'png' })
        image = `data:image/png;base64,${buffer.toString('base64')}`
      }
    }
    return {
      status: 'challenge',
      challengeId: id,
      type,
      image,
      hint: hint ?? '请输入验证码',
    }
  }

  private async persistStorageState(): Promise<void> {
    try {
      const context = await this.browser.ensure()
      const state = await context.storageState()
      const dir = path.join(this.opts.dataDir, 'accounts')
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'default.json'), JSON.stringify(state), { mode: 0o600 })
      // 登录成功：撤销「已退出」标记，恢复重启免登录
      fs.rmSync(path.join(dir, 'logged-out'), { force: true })
    } catch {
      // 备份失败不影响登录主流程
    }
  }

  private async cleanup(state: QrState): Promise<void> {
    await this.safeClose(state.popup)
    if (state.temporary) await this.safeClose(state.page)
  }

  private async safeClose(page?: Page): Promise<void> {
    if (!page || page.isClosed()) return
    await page.close().catch(() => {})
  }

  private async readAccount(page: Page): Promise<AccountInfo> {
    const title = await page.title().catch(() => '')
    return {
      name: title.replace(/\s*[-|].*$/, '').trim() || '经营宝账号',
      storeCount: 0,
    }
  }
}

export const MERCHANT_UNVERIFIED_AT = new Date().toISOString()
