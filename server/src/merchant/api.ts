import type { Page } from 'playwright-core'
import { sha256, schemaHash } from '../collectors/schema'
import type { RawCapture } from '../collectors/types'
import type { SyncModule } from '../sync'

export interface ApiCallOptions {
  method?: 'GET' | 'POST'
  body?: unknown
  /** 以 x-www-form-urlencoded 提交（经营参谋 /mda、/gateway/mda、/gateway/adviser 都是表单接口） */
  form?: Record<string, string | number>
}

/** 经营宝业务接口都在这个域下（登录页在 ecom/epassport，不能用页面 origin 拼 URL） */
export const MERCHANT_API_ORIGIN = 'https://e.dianping.com'

/**
 * 调经营宝接口（不依赖页面 DOM，纯 API 取数）。
 *
 * 两条通道：
 * 1. `context.request`（首选）：复用浏览器 Cookie，不受页面域名与 CORS 限制；
 * 2. 页面内 `fetch`（兜底）：页面当前就在 e.dianping.com 时同源可用。
 *
 * ⚠️ base URL 固定 e.dianping.com：登录后页面可能停在 ecom.meituan.com，
 * 用页面 origin 拼路径会全部返回 602/404（曾把门店/商品写成空数组）。
 */
export class MerchantApi {
  constructor(
    private readonly page: Page,
    private readonly module: SyncModule,
  ) {}

  async call<T>(path: string, options: ApiCallOptions = {}): Promise<T> {
    const method = options.method ?? 'GET'
    const absolute = /^https?:\/\//.test(path) ? path : `${MERCHANT_API_ORIGIN}${path}`
    const result = options.form
      ? await this.sendForm(absolute, options.form)
      : await this.send(absolute, method, options.body)

    const raw = this.toRaw(path, method, result.status, result.text)
    if (result.status >= 400) {
      throw new Error(`${method} ${path} → HTTP ${result.status}`)
    }
    let json: unknown
    try {
      json = JSON.parse(result.text)
    } catch {
      throw new Error(`${method} ${path} 返回的不是 JSON`)
    }
    const envelope = json as {
      code?: number
      msg?: unknown
      status?: number
      message?: string
      success?: boolean
    }
    const code = typeof envelope.code === 'number' ? envelope.code : envelope.status
    // gateway 用 200 / 10000；经营参谋（/mda、/gateway/mda、/gateway/adviser）用 0 表示成功
    if (typeof code === 'number' && code !== 0 && code !== 200 && code !== 10000) {
      const detail = typeof envelope.msg === 'string' ? envelope.msg : envelope.message
      throw new Error(`${method} ${path} → ${code} ${detail ?? ''}`)
    }
    this.raw.push(raw)
    return json as T
  }

  private async send(url: string, method: string, body: unknown): Promise<{ status: number; text: string }> {
    // 1) 首选页面内 fetch：走渲染进程的真实请求指纹，风控接口（recentStats 等）只认这条
    await this.ensureApiPage()
    const fromPage = await this.page
      .evaluate(
        async ({ url, method, body }) => {
          const response = await fetch(url, {
            method,
            credentials: 'include',
            headers: body === undefined ? undefined : { 'content-type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
          })
          return { status: response.status, text: await response.text() }
        },
        { url, method, body },
      )
      .catch(() => null)
    if (fromPage && fromPage.status < 400) return fromPage

    // 2) 兜底 context.request（不受 CORS/页面域名限制，但部分接口会被 WAF 拦）
    try {
      const context = this.page.context()
      const response =
        method === 'POST'
          ? await context.request.post(url, {
              data: body ?? {},
              headers: { 'content-type': 'application/json' },
              timeout: 30_000,
            })
          : await context.request.get(url, { timeout: 30_000 })
      return { status: response.status(), text: await response.text() }
    } catch (error) {
      if (fromPage) return fromPage
      throw error
    }
  }

  /** 表单提交（经营参谋/客流/核销这些接口只接受 x-www-form-urlencoded） */
  private async sendForm(
    url: string,
    form: Record<string, string | number>,
  ): Promise<{ status: number; text: string }> {
    const body = new URLSearchParams(
      Object.entries(form).map(([key, value]) => [key, String(value)]),
    ).toString()

    await this.ensureApiPage()
    const fromPage = await this.page
      .evaluate(
        async ({ url, body }) => {
          const response = await fetch(url, {
            method: 'POST',
            credentials: 'include',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body,
          })
          return { status: response.status, text: await response.text() }
        },
        { url, body },
      )
      .catch(() => null)
    if (fromPage && fromPage.status < 400) return fromPage

    const context = this.page.context()
    const response = await context.request.post(url, {
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      data: body,
      timeout: 30_000,
    })
    return { status: response.status(), text: await response.text() }
  }

  /** 页面必须停在 e.dianping.com，页面内 fetch 才是同源、才带得上风控需要的上下文 */
  private async ensureApiPage(): Promise<void> {
    if (/^https:\/\/e\.dianping\.com\//.test(this.page.url())) return
    await this.page
      .goto(`${MERCHANT_API_ORIGIN}/app/merchant-platform`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      })
      .catch(() => {})
  }

  /** 取走本次采集产生的原始响应（落 raw_payload 用） */
  takeRaw(): RawCapture[] {
    return [...this.raw]
  }

  private readonly raw: RawCapture[] = []

  private toRaw(path: string, method: string, status: number, text: string): RawCapture {
    return {
      module: this.module,
      url: path,
      method,
      status,
      body: text.slice(0, 200_000),
      sha256: sha256(text),
      schemaHash: schemaHash(safeJson(text)),
      collectedAt: new Date().toISOString(),
    }
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text.slice(0, 500)
  }
}
