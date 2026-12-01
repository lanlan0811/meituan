import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { ApiError } from './api-error'

/**
 * 本地 API 的安全边界。
 *
 * 后端跑在 127.0.0.1 上，握着真实的经营宝会话，所以三条线都必须守住：
 *
 * 1. **Host 校验**：只认回环主机名。防止 DNS rebinding——外部域名解析到 127.0.0.1 时，
 *    浏览器发出的 Host 会是攻击者域名，这里直接 403。
 * 2. **Origin 校验**：带了 Origin 就必须在白名单里。这是防 CSRF / 跨站读取的主闸门
 *    （原来 `/api/events` 会把任意 Origin 回显回去，等于给跨站开了条读会话的口子）。
 * 3. **接口令牌**：没有 Origin 的客户端（curl、脚本、别的本地程序）必须带令牌。
 *    令牌落在数据目录的 `api-token` 文件里（0600），渲染层通过 Electron IPC
 *    或 dev/preview 注入的 meta 拿到，脚本直接读文件。
 *
 * 说明：同一用户下的进程本来就能直接读 SQLite 与会话备份，令牌挡不住这种同级访问；
 * 它挡住的是「本机其他用户 / 无关程序 / 误连端口的东西」，以及将来后端上服务器时的裸奔。
 */

export const API_TOKEN_FILE = 'api-token'
export const API_TOKEN_HEADER = 'x-api-token'
/** 免令牌白名单：只放不需要会话的只读探针（验收脚本用它判断后端是否起来了） */
export const PUBLIC_PATHS = ['/api/health']

/** 读已有令牌，没有就生成一个并落盘（0600）；`API_TOKEN` 环境变量可覆盖（测试/CI 用） */
export function ensureApiToken(dataDir: string, override?: string): string {
  const fromEnv = override?.trim()
  if (fromEnv) return fromEnv

  const file = path.join(dataDir, API_TOKEN_FILE)
  try {
    const existing = fs.readFileSync(file, 'utf8').trim()
    if (existing.length >= 32) return existing
  } catch {
    // 没文件（或读不了）就新建
  }

  const token = crypto.randomBytes(32).toString('base64url')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.writeFileSync(file, token, { mode: 0o600 })
  return token
}

/** 定长比较，避免按字节提前返回泄漏令牌前缀 */
export function tokenMatches(expected: string, received?: string): boolean {
  if (!expected || !received) return false
  const a = Buffer.from(expected)
  const b = Buffer.from(received)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

/** Host 必须是回环主机名（端口不校验：端口号不构成重绑定风险，校验反而会误伤临时端口） */
export function isLoopbackHost(hostHeader?: string): boolean {
  // 没有 Host 头说明不是 HTTP/1.1 的浏览器请求，交给令牌那道闸门
  if (!hostHeader) return true
  const host = hostHeader.replace(/:\d+$/, '').toLowerCase()
  return ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host)
}

/** 没有 Origin = 非浏览器客户端（交给令牌）；有 Origin 就必须在白名单里 */
export function isAllowedOrigin(origin: string | undefined, allowed: string[]): boolean {
  if (!origin) return true
  return allowed.includes(origin)
}

/** 令牌来源：请求头 → Bearer → 查询参数（EventSource 不能自定义请求头，只能走 query） */
export function readRequestToken(request: FastifyRequest): string | undefined {
  const header = request.headers[API_TOKEN_HEADER]
  if (typeof header === 'string' && header.trim()) return header.trim()

  const authorization = request.headers.authorization
  if (typeof authorization === 'string' && authorization.toLowerCase().startsWith('bearer ')) {
    return authorization.slice(7).trim()
  }

  const query = request.query as { token?: unknown } | undefined
  if (query && typeof query.token === 'string' && query.token.trim()) return query.token.trim()
  return undefined
}

export interface ApiSecurityOptions {
  token: string
  allowedOrigins: string[]
}

/** 注册全局守卫；必须在业务路由之前 addHook，否则不生效 */
export function registerApiSecurity(app: FastifyInstance, options: ApiSecurityOptions): void {
  const { token, allowedOrigins } = options

  app.addHook('onRequest', async (request) => {
    if (!isLoopbackHost(request.headers.host)) {
      throw new ApiError('BAD_HOST', '只接受本机回环地址访问（Host 校验失败，可能是 DNS rebinding）')
    }

    const origin = request.headers.origin
    if (!isAllowedOrigin(origin, allowedOrigins)) {
      throw new ApiError('BAD_ORIGIN', `来源 ${origin} 不在白名单，请用本项目的前端访问`)
    }

    const url = request.url.split('?')[0] ?? request.url
    if (PUBLIC_PATHS.includes(url)) return

    if (!tokenMatches(token, readRequestToken(request))) {
      throw new ApiError(
        'UNAUTHORIZED',
        `缺少或错误的接口令牌：请带上 ${API_TOKEN_HEADER} 请求头（脚本读数据目录里的 ${API_TOKEN_FILE}）`,
      )
    }
  })
}
