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

interface RequestOptions {
  method?: 'GET' | 'POST'
  body?: unknown
  timeoutMs?: number
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, timeoutMs = 15_000 } = options
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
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
