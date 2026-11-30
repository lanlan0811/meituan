import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  AccountInfo,
  ChallengeSubmitResult,
  LoginChallenge,
  PasswordLoginResult,
  QrChallenge,
  QrStatusResponse,
} from '../../../shared/domain'
import { ApiError } from '../api-error'
import { nowIso } from '../config'
import type { AuthProvider, KeepAliveResult } from './provider'
import { clickAny, firstVisible, MerchantBrowser } from '../merchant/browser'

interface Selectors {
  loginUrl: string
  homeUrl: string
  qr: string[]
  passwordTab: string[]
  accountInput: string[]
  passwordInput: string[]
  captchaInput: string[]
  captchaImage: string[]
  submit: string[]
  loggedInMarker: string[]
  errorText: string[]
}

function loadSelectors(): Selectors {
  const file = path.join(import.meta.dirname, '..', 'merchant', 'selectors.json')
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Selectors
}

interface QrState {
  id: string
  createdAt: number
  expiresAt: number
}

interface ChallengeState {
  id: string
  type: 'captcha' | 'sms'
  createdAt: number
}

/**
 * 经营宝真实登录通道（M0 联调对象）。
 *
 * 实现方式：不逆向登录协议，而是驱动一个真实 Chromium 打开经营宝登录页：
 * - 扫码：把登录页上的二维码截图搬给我们的 UI；
 * - 密码：把我们的表单值填进真实登录页；
 * - 验证码：截图搬回来，用户输入的码再填回去；
 * - 登录成功：持久化 profile + storageState，后续采集复用同一个上下文（mtgsig 由页面自己生成）。
 *
 * ⚠️ 选择器基于公开页面结构推测，尚未用真实账号验证（M0 任务）。
 * 页面改版时应只改 merchant/selectors.json，不改这里。
 */
export class MerchantAuthProvider implements AuthProvider {
  readonly kind = 'merchant-web' as const
  private readonly selectors = loadSelectors()
  private readonly qr = new Map<string, QrState>()
  private readonly challenges = new Map<string, ChallengeState>()

  constructor(
    private readonly browser: MerchantBrowser,
    private readonly opts: { loginUrl?: string; dataDir: string },
  ) {}

  private get loginUrl(): string {
    return this.opts.loginUrl ?? this.selectors.loginUrl
  }

  /** 采集器复用同一个浏览器上下文（登录态、指纹、Cookie 全在里面） */
  async page(): Promise<import('playwright-core').Page> {
    return this.browser.page()
  }

  /** 登录成功后备份 storageState：profile 万一被清掉，还能自动恢复登录态 */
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

  async startQr(): Promise<QrChallenge> {
    const page = await this.browser.page()
    await page.goto(this.loginUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    await page.waitForTimeout(1500)

    // 登录页可能默认是扫码，也可能先停在密码 tab，先尝试点回扫码
    const hasQr = await firstVisible(page, this.selectors.qr, 3000)
    if (!hasQr) {
      throw new ApiError('LOGIN_PAGE_CHANGED', '没在经营宝登录页找到二维码，可能页面改版了（改 merchant/selectors.json）')
    }

    const locator = await this.pickQr(page)
    if (!locator) throw new ApiError('LOGIN_PAGE_CHANGED', '二维码元素不可见')
    const buffer = await locator.screenshot({ type: 'png' })

    const id = randomUUID()
    const createdAt = Date.now()
    this.qr.set(id, { id, createdAt, expiresAt: createdAt + 120_000 })
    return {
      challengeId: id,
      image: `data:image/png;base64,${buffer.toString('base64')}`,
      expiresAt: new Date(createdAt + 120_000).toISOString(),
    }
  }

  async pollQr(challengeId: string): Promise<QrStatusResponse> {
    const state = this.qr.get(challengeId)
    if (!state) return { status: 'expired', message: '二维码已过期，请刷新' }
    if (Date.now() > state.expiresAt) {
      this.qr.delete(challengeId)
      return { status: 'expired', message: '二维码已过期，请刷新' }
    }

    const page = await this.browser.page()
    if (await this.isLoggedIn(page)) {
      this.qr.delete(challengeId)
      await this.persistStorageState()
      return { status: 'confirmed', account: await this.readAccount(page) }
    }
    return { status: 'pending' }
  }

  async password(account: string, password: string): Promise<PasswordLoginResult> {
    const page = await this.browser.page()
    await page.goto(this.loginUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 })
    await page.waitForTimeout(1200)

    await clickAny(page, this.selectors.passwordTab)
    await page.waitForTimeout(600)

    const accountInput = await this.pick(page, this.selectors.accountInput)
    const passwordInput = await this.pick(page, this.selectors.passwordInput)
    if (!accountInput || !passwordInput) {
      throw new ApiError('LOGIN_PAGE_CHANGED', '没找到账号/密码输入框，登录页可能改版了')
    }
    await accountInput.fill(account)
    await passwordInput.fill(password)
    await clickAny(page, this.selectors.submit)

    return this.afterSubmit(page)
  }

  async submitChallenge(challengeId: string, code: string): Promise<ChallengeSubmitResult> {
    const state = this.challenges.get(challengeId)
    if (!state) throw new ApiError('CHALLENGE_EXPIRED', '验证码已过期，请重新登录')
    const page = await this.browser.page()
    const input = await this.pick(page, this.selectors.captchaInput)
    if (!input) throw new ApiError('LOGIN_PAGE_CHANGED', '没找到验证码输入框')
    await input.fill(code)
    await clickAny(page, this.selectors.submit)
    this.challenges.delete(challengeId)
    return this.afterSubmit(page)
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
    this.qr.clear()
    this.challenges.clear()
    await this.browser.close()
  }

  private async afterSubmit(page: import('playwright-core').Page): Promise<PasswordLoginResult> {
    await page.waitForTimeout(2500)

    if (await this.isLoggedIn(page)) {
      await this.persistStorageState()
      return { status: 'ok', account: await this.readAccount(page) }
    }

    const captchaVisible = await firstVisible(page, this.selectors.captchaImage, 1200)
    if (captchaVisible) {
      return this.captureChallenge(page, 'captcha')
    }

    const body = (await page.locator('body').innerText().catch(() => '')).slice(0, 2000)
    if (/滑块|拖动|安全验证/.test(body)) {
      throw new ApiError('NOT_SUPPORTED', '该账号触发了滑块验证，请改用扫码登录（不做滑块自动化）')
    }
    if (/验证码/.test(body)) {
      return this.captureChallenge(page, 'sms', '美团要求输入验证码，请查收短信')
    }
    if (/密码错误|账号或密码|账号不存在|登录失败/.test(body)) {
      throw new ApiError('INVALID_CREDENTIALS', '账号或密码不正确')
    }
    throw new ApiError('UPSTREAM_FAILED', '登录结果无法识别，请改用扫码登录')
  }

  private async captureChallenge(
    page: import('playwright-core').Page,
    type: 'captcha' | 'sms',
    hint?: string,
  ): Promise<LoginChallenge> {
    const id = randomUUID()
    this.challenges.set(id, { id, type, createdAt: Date.now() })
    let image: string | undefined
    if (type === 'captcha') {
      const locator = await this.pick(page, this.selectors.captchaImage)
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

  private async isLoggedIn(page: import('playwright-core').Page): Promise<boolean> {
    const url = page.url()
    if (/login|passport|signin|captcha/i.test(url)) return false
    if (!/e\.dianping\.com/.test(url)) return false
    return firstVisible(page, this.selectors.loggedInMarker, 1200)
  }

  private async readAccount(page: import('playwright-core').Page): Promise<AccountInfo> {
    const title = await page.title().catch(() => '')
    return {
      name: title.replace(/\s*[-|].*$/, '').trim() || '经营宝账号',
      storeCount: 0,
    }
  }

  private async pickQr(page: import('playwright-core').Page) {
    return this.pick(page, this.selectors.qr)
  }

  private async pick(page: import('playwright-core').Page, selectors: string[]) {
    for (const selector of selectors) {
      const locator = page.locator(selector).first()
      if ((await locator.count()) > 0 && (await locator.isVisible().catch(() => false))) return locator
    }
    return null
  }
}

export const MERCHANT_UNVERIFIED_AT = nowIso()
