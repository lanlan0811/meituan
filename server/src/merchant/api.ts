import type { Page } from 'playwright-core'
import { sha256, schemaHash } from '../collectors/schema'
import type { RawCapture } from '../collectors/types'
import type { SyncModule } from '../sync'

export interface ApiCallOptions {
  method?: 'GET' | 'POST'
  body?: unknown
}

/**
 * 在已登录页面里直接调经营宝接口：
 * 同源 fetch 自动带 Cookie；这些 gateway 接口实测不校验 mtgsig（只要 Cookie 有效），
 * 所以不依赖页面 DOM，纯 API 取数。
 */
export class MerchantApi {
  constructor(
    private readonly page: Page,
    private readonly module: SyncModule,
  ) {}

  async call<T>(path: string, options: ApiCallOptions = {}): Promise<T> {
    const method = options.method ?? 'GET'
    // 相对路径在 about:blank / 非经营宝页面里会 fetch 失败，统一补成绝对 URL
    let origin = 'https://e.dianping.com'
    try {
      origin = new URL(this.page.url()).origin
    } catch {
      // 页面还没导航，用默认域名
    }
    const absolute = /^https?:\/\//.test(path) ? path : `${origin}${path}`
    const result = await this.page.evaluate(
      async ({ url, method, body }) => {
        const response = await fetch(url, {
          method,
          credentials: 'include',
          headers: body === undefined ? undefined : { 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        })
        const text = await response.text()
        return { status: response.status, text }
      },
      { url: absolute, method, body: options.body },
    )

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
    const envelope = json as { code?: number; msg?: string; success?: boolean }
    if (typeof envelope.code === 'number' && envelope.code !== 200 && envelope.code !== 10000) {
      throw new Error(`${method} ${path} → ${envelope.code} ${envelope.msg ?? ''}`)
    }
    this.raw.push(raw)
    return json as T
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
