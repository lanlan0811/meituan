import fs from 'node:fs'
import type { WriteModule } from '../../../shared/domain'
import { ApiError } from '../api-error'
import { MerchantApi } from '../merchant/api'
import type { SyncModule } from '../sync'
import type { WriteContext } from './types'

/**
 * 真实通道写接口的「录制 → 回放」。
 *
 * 美团侧的具体接口（path / method / body）必须来自录制，绝不能凭猜测拼。
 * `server/src/merchant/write-endpoints.json` 里每个操作默认 `enabled:false`，
 * 只有录到真实请求并填好模板、人工置 `enabled:true` 后才会被回放。
 */
export const UPSTREAM_OPS = [
  'review.reply',
  'review.batch-reply',
  'store.accepting',
  'product.create',
  'product.update',
  'price.update',
  'price.align',
] as const

export type UpstreamOp = (typeof UPSTREAM_OPS)[number]

export interface WriteEndpoint {
  enabled: boolean
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path?: string
  /** JSON body 模板，字符串里的 {{reviewId}} 会被替换 */
  body?: unknown
  /** 表单提交模板（部分经营宝接口只接受 x-www-form-urlencoded） */
  form?: Record<string, string | number>
  /** 录制说明：从哪个动作录到的、有哪些前提 */
  note?: string
}

/**
 * 端点配置的位置，按顺序找：
 * 1. `WRITE_ENDPOINTS_FILE` 环境变量（打包后的桌面端会显式指到 resources 里）；
 * 2. 开发态：`server/src/writes` 上一级 → `server/src/merchant/write-endpoints.json`；
 * 3. 打包态：esbuild 把入口打到 `server/dist/index.js`，配置被复制到 `server/dist/merchant/`。
 */
const ENDPOINT_CANDIDATES: Array<string | URL> = [
  new URL('../merchant/write-endpoints.json', import.meta.url),
  new URL('./merchant/write-endpoints.json', import.meta.url),
]

let cache: { key: string; mtimeMs: number; data: Record<string, WriteEndpoint> } | null = null

function endpointsCandidates(): Array<string | URL> {
  const override = process.env.WRITE_ENDPOINTS_FILE?.trim()
  return override ? [override] : ENDPOINT_CANDIDATES
}

function keyOf(location: string | URL): string {
  return typeof location === 'string' ? location : location.pathname
}

export function loadWriteEndpoints(): Record<string, WriteEndpoint> {
  for (const location of endpointsCandidates()) {
    const key = keyOf(location)
    try {
      const stat = fs.statSync(location)
      if (cache && cache.key === key && cache.mtimeMs === stat.mtimeMs) return cache.data
      const data = JSON.parse(fs.readFileSync(location, 'utf8')) as Record<string, WriteEndpoint>
      cache = { key, mtimeMs: stat.mtimeMs, data }
      return data
    } catch {
      // 不在这个位置，继续下一个候选
    }
  }
  return {}
}

/** 已录制且启用的端点；没有就返回 undefined（调用方应拒绝提交） */
export function writeEndpoint(op: string): WriteEndpoint | undefined {
  const spec = loadWriteEndpoints()[op]
  if (!spec || !spec.enabled || !spec.path) return undefined
  return spec
}

export function recordedUpstreamCount(): number {
  return UPSTREAM_OPS.filter((op) => Boolean(writeEndpoint(op))).length
}

export function totalUpstreamCount(): number {
  return UPSTREAM_OPS.length
}

export function unrecordedReason(op: string): string {
  const spec = loadWriteEndpoints()[op]
  const note = spec?.note?.trim()
  return (
    `真实通道尚未录制这个写接口（${op}），不会向美团提交。` +
    `${note ? `${note} ` : ''}先运行 pnpm probe:write 录制一次真实操作，把 path/method/body 填进 ` +
    'server/src/merchant/write-endpoints.json 并置 enabled:true。'
  )
}

/** 两次真实提交之间至少间隔 1.2s（风控），且绝不自动重试 */
const MIN_SUBMIT_GAP_MS = 1_200
let lastSubmitAt = 0

async function waitSubmitGap(): Promise<void> {
  const wait = lastSubmitAt + MIN_SUBMIT_GAP_MS - Date.now()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
  lastSubmitAt = Date.now()
}

const MODULE_OF: Record<string, WriteModule> = {
  'review.reply': 'reviews',
  'review.batch-reply': 'reviews',
  'store.accepting': 'stores',
  'product.create': 'products',
  'product.update': 'products',
  'price.update': 'prices',
  'price.align': 'prices',
}

export function interpolate(template: string, params: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g, (_match, key: string) => {
    const value = params[key]
    return value === undefined || value === null ? '' : String(value)
  })
}

export function interpolateBody(body: unknown, params: Record<string, unknown>): unknown {
  if (typeof body === 'string') {
    // 整串就是一个占位符时按模板要求的类型输出：
    //   {{reviewId:number}} → 3589679186（数字）
    //   {{accepting:bool}}  → true / false
    //   {{storeId}}         → "500263599"（默认保持字符串，经营宝的 shopIdStr 就是字符串）
    const whole = /^\{\{\s*([A-Za-z0-9_.]+)\s*(?::\s*(number|string|bool))?\s*\}\}$/.exec(body)
    if (whole) {
      const value = params[whole[1] ?? '']
      const fallback = value === undefined || value === null ? '' : value
      switch (whole[2]) {
        case 'number': {
          const num = Number(typeof fallback === 'string' ? fallback.trim() : fallback)
          return Number.isFinite(num) ? num : 0
        }
        case 'bool':
          return typeof fallback === 'boolean' ? fallback : String(fallback) === 'true'
        case 'string':
          return String(fallback)
        default:
          if (typeof value === 'number' || typeof value === 'boolean') return value
          return value === undefined || value === null ? '' : String(value)
      }
    }
    return interpolate(body, params)
  }
  if (Array.isArray(body)) return body.map((item) => interpolateBody(item, params))
  if (body && typeof body === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
      out[key] = interpolateBody(value, params)
    }
    return out
  }
  return body
}

async function withTimeout<T>(task: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      task,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`等待上游响应超过 ${Math.round(timeoutMs / 1000)}s`)), timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * 回放一次录制的写请求。
 * 30s 超时；失败不重试（避免重复回复 / 重复改价）。
 */
export async function replayWrite(
  ctx: WriteContext,
  op: UpstreamOp,
  params: Record<string, unknown>,
): Promise<unknown> {
  const spec = writeEndpoint(op)
  if (!spec) throw new ApiError('NOT_SUPPORTED', unrecordedReason(op))

  const page = ctx.provider.page ? await ctx.provider.page().catch(() => undefined) : undefined
  if (!page) throw new ApiError('NOT_SUPPORTED', '真实通道浏览器未启动，无法提交；请先在门店页完成登录')

  await waitSubmitGap()

  const path = interpolate(spec.path ?? '', params)
  const body = spec.body === undefined ? undefined : interpolateBody(spec.body, params)
  const form = spec.form
    ? Object.fromEntries(
        Object.entries(spec.form).map(([key, value]) => [key, interpolate(String(value), params)]),
      )
    : undefined

  const api = new MerchantApi(page, (MODULE_OF[op] ?? 'reviews') as SyncModule)
  const call = api.call<unknown>(path, { method: (spec.method ?? 'POST') as 'GET' | 'POST', body, form })
  return withTimeout(call, 30_000)
}
