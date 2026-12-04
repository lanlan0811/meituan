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
  | 'CONFLICT'
  | 'IRREVERSIBLE'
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
 * 把「本地访问闸门」的错误翻成用户能照着做的提示。
 *
 * 这几条的后端原文是写给 curl / 脚本的（"请带上 x-api-token 请求头"），直接显示在
 * 界面里会让人以为要手动配令牌——真正的原因是页面手里的令牌和后端对不上。
 * 原文只 warn 一次，留给排查用。
 */
const warned = new Set<string>()

function warnOnce(code: string, message: string): void {
  const key = `${code}:${message}`
  if (warned.has(key)) return
  warned.add(key)
  console.warn('[api]', code, message)
}

export function describeError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback
  switch (error.code) {
    case 'UNAUTHORIZED':
      warnOnce(error.code, error.message)
      return '本地数据服务的访问令牌对不上：请重启桌面端（或刷新页面）后再试'
    case 'BAD_ORIGIN':
      warnOnce(error.code, error.message)
      return '当前页面来源不被数据服务接受：请从桌面端或 pnpm dev 打开'
    case 'BAD_HOST':
      warnOnce(error.code, error.message)
      return '只能通过 127.0.0.1 / localhost 访问本机数据服务'
    default:
      return error.message
  }
}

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
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: unknown
  timeoutMs?: number
}

function requestHeaders(body: unknown, token: string | null): Record<string, string> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers[TOKEN_HEADER] = token
  return headers
}

function errorFromResponse(status: number, text: string): ApiError {
  try {
    const payload = JSON.parse(text) as { error?: { code?: string; message?: string } } | null
    return new ApiError(
      (payload?.error?.code as ClientErrorCode | undefined) ?? 'UNKNOWN',
      payload?.error?.message ?? `请求失败（${status}）`,
      status,
    )
  } catch {
    return new ApiError('UNKNOWN', text.slice(0, 200) || `请求失败（${status}）`, status)
  }
}

function offlineError(error: unknown): ApiError {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return new ApiError('OFFLINE', '数据服务响应超时，请确认后端已启动', 0)
  }
  return new ApiError('OFFLINE', '连不上数据服务，请先启动后端（pnpm api）', 0)
}

async function send<T>(path: string, options: RequestOptions, token: string | null): Promise<T> {
  const { method = 'GET', body, timeoutMs = 15_000 } = options
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: requestHeaders(body, token),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    })

    if (response.status === 204) return undefined as T

    const text = await response.text()
    if (!response.ok) throw errorFromResponse(response.status, text)
    const payload = text ? (JSON.parse(text) as unknown) : null
    return payload as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw offlineError(error)
  } finally {
    window.clearTimeout(timer)
  }
}

/** 取纯文本响应（CSV 导出用；同样带令牌、同样把错误码翻成 ApiError） */
async function sendText(path: string, options: RequestOptions, token: string | null): Promise<string> {
  const { method = 'GET', body, timeoutMs = 30_000 } = options
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: requestHeaders(body, token),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    })
    const text = await response.text()
    if (!response.ok) throw errorFromResponse(response.status, text)
    return text
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw offlineError(error)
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

export async function requestText(path: string, options: RequestOptions = {}): Promise<string> {
  const token = await resolveToken()
  try {
    return await sendText(path, options, token)
  } catch (error) {
    if (error instanceof ApiError && error.code === 'UNAUTHORIZED') {
      cachedToken = undefined
      const fresh = await resolveToken()
      if (fresh && fresh !== token) return sendText(path, options, fresh)
    }
    throw error
  }
}

/** 把文本（CSV 等）存成本地文件；Electron 与浏览器行为一致 */
export function downloadTextFile(filename: string, text: string, mime = 'text/csv;charset=utf-8'): void {
  const blob = new Blob([text], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
}
