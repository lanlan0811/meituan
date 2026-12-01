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

interface Selectors {
  loginUrl: string
  homeUrl: string
  loginFrameHost?: string
  wechatTab?: string[]
  qr: string[]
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
  const file = path.join(import.meta.dirname, '..', 'merchant', 'selectors.json')
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Selectors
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

  /** 采集/保活前调用：保证当前页面在经营宝域名下（否则相对路径 fetch 会失败） */
  async ensureReady(): Promise<Page> {
    const page = await this.browser.page()
    if (!/e\.dianping\.com/.test(page.url())) {
      await page
        .goto(this.selectors.homeUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
        .catch(() => {})
    }
    return page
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

    // 微信登录会新开弹窗；不弹窗时兜底在当前页里找二维码
    const popupPromise = context.waitForEvent('page', { timeout: 10_000 }).catch(() => null)
    const clicked = await this.clickInFrameRetry(frame, this.selectors.wechatTab ?? ['text=微信登录'], 12_000)
    if (!clicked) {
      await this.safeClose(page)
      throw new ApiError('LOGIN_PAGE_CHANGED', '没找到「微信登录」入口，登录页可能改版了')
    }

    const popup = (await popupPromise) ?? undefined
    const qrPage = popup ?? page
    await qrPage.waitForTimeout(2500)

    const qr = await this.pickInPage(qrPage, this.selectors.qr)
    if (!qr) {
      await this.safeClose(popup ?? page)
      if (popup) await this.safeClose(page)
      throw new ApiError('LOGIN_PAGE_CHANGED', '没截到微信登录二维码，登录页可能改版了')
    }

    const buffer = await qr.screenshot({ type: 'png' })
    const createdAt = Date.now()
    const id = randomUUID()
    this.qrStates.set(id, { id, createdAt, expiresAt: createdAt + QR_TTL_MS, page, popup, temporary: true })

    return {
      challengeId: id,
      image: `data:image/png;base64,${buffer.toString('base64')}`,
      expiresAt: new Date(createdAt + QR_TTL_MS).toISOString(),
      hint: '请用微信扫码，扫完后在手机上确认登录',
    }
  }

  async pollQr(challengeId: string): Promise<QrStatusResponse> {
    const state = this.qrStates.get(challengeId)
    if (!state) return { status: 'expired', message: '二维码已过期，请刷新' }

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

  async keepAlive(): Promise<KeepAliveResult> {
    try {
      const page = await this.browser.page()
      await page.goto(this.selectors.homeUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
      await page.waitForTimeout(1200)
      if (await this.isLoggedIn(page)) return { ok: true }
      return { ok: false, reason: '经营宝把页面踢回了登录页' }
    } catch (error) {
      return { ok: false, reason: error instanceof Error ? error.message : String(error) }
    }
  }

  async logout(): Promise<void> {
    const context = await this.browser.ensure()
    await context.clearCookies()
    for (const state of this.qrStates.values()) await this.cleanup(state)
    this.qrStates.clear()
    this.challenges.clear()
    await this.browser.close()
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

  private async pickInPage(page: Page, selectors: string[]) {
    const direct = await this.pickInFrame(page.mainFrame(), selectors)
    if (direct) return direct
    for (const frame of page.frames()) {
      const found = await this.pickInFrame(frame, selectors)
      if (found) return found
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
      const context = await this.browser.ensure()
      const url = page.url()
      // 必须真的回到经营宝后台；登录页（ecom/epassport/bizaccount）都不算
      if (!/e\.dianping\.com\/app\/merchant-platform/.test(url)) return false
      const cookies = await context.cookies('https://e.dianping.com')
      const names = new Set(cookies.map((cookie) => cookie.name))
      // 只认真正的登录态 Cookie；_lxsdk/dianping 这类埋点 Cookie 未登录也存在，不能作为依据
      return (this.selectors.loginCookieNames ?? ['dper', 'dper2']).some((name) => names.has(name))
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
