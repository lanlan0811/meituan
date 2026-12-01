/** 后端 HTTP 客户端：统一 baseURL、JSON、超时与错误码 */

export const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? 'http://127.0.0.1:8787'

export type ClientErrorCode =
  | 'OFFLINE'
  | 'NOT_LOGGED_IN'
  | 'NEEDS_REAUTH'
  | 'NOT_SUPPORTED'
  | 'UPSTREAM_FAILED'
  | 'INVALID_CREDENTIALS'
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'BAD_ORIGIN'
  | 'BAD_HOST'
  | 'UNKNOWN'

export class ApiError extends Error {
  constructor(
    readonly code: ClientErrorCode,
    message: string,
    readonly status = 0,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

const TOKEN_HEADER = 'x-api-token'

/**
 * 接口令牌从哪来：
 * - 桌面端：Electron 主进程读数据目录里的 `api-token`，经 preload 的 IPC 给渲染层；
 * - Web（dev / preview）：Vite 插件把同一个令牌注入成 `<meta name="api-token">`。
 * 两边都不落 localStorage，也不出现在 URL 里。
 */
let cachedToken: string | null | undefined

async function resolveToken(): Promise<string | null> {
  if (cachedToken !== undefined) return cachedToken

  let token: string | null = null
  try {
    const fromDesktop = await window.desktop?.apiToken?.()
    if (fromDesktop) token = fromDesktop
  } catch {
    // Web 环境没有这个桥，忽略
  }
  if (!token) {
    token = document.querySelector('meta[name="api-token"]')?.getAttribute('content') ?? null
  }
  cachedToken = token
  return token
}

interface RequestOptions {
  method?: 'GET' | 'POST'
  body?: unknown
  timeoutMs?: number
}

async function send<T>(path: string, options: RequestOptions, token: string | null): Promise<T> {
  const { method = 'GET', body, timeoutMs = 15_000 } = options
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (token) headers[TOKEN_HEADER] = token

    const response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    })

    if (response.status === 204) return undefined as T

    const text = await response.text()
    const payload = text ? (JSON.parse(text) as unknown) : null

    if (!response.ok) {
      const error = (payload as { error?: { code?: string; message?: string } } | null)?.error
      throw new ApiError(
        (error?.code as ClientErrorCode | undefined) ?? 'UNKNOWN',
        error?.message ?? `请求失败（${response.status}）`,
        response.status,
      )
    }

    return payload as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('OFFLINE', '数据服务响应超时，请确认后端已启动', 0)
    }
    throw new ApiError('OFFLINE', '连不上数据服务，请先启动后端（pnpm api）', 0)
  } finally {
    window.clearTimeout(timer)
  }
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const token = await resolveToken()
  try {
    return await send<T>(path, options, token)
  } catch (error) {
    // 后端重启换了令牌（或首次没拿到）时，清缓存再取一次；仍失败就把错抛给页面
    if (error instanceof ApiError && error.code === 'UNAUTHORIZED') {
      cachedToken = undefined
      const fresh = await resolveToken()
      if (fresh && fresh !== token) return send<T>(path, options, fresh)
    }
    throw error
  }
}
