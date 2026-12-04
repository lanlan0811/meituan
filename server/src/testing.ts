import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { createApp, type CreatedApp } from './server'

/**
 * 单测公用的小工具：临时数据目录 + 本地令牌 + inject 封装。
 * 只被 `*.test.ts` 引用，不参与运行时逻辑。
 */

const cleanups: Array<() => Promise<void>> = []
let token = ''

export interface TestApp extends CreatedApp {
  dataDir: string
}

export async function makeApp(overrides: Parameters<typeof createApp>[0] = {}): Promise<TestApp> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'dental-ops-write-'))
  const created = await createApp({ dataDir, port: 0, ...overrides })
  token = created.ctx.apiToken
  cleanups.push(async () => {
    await created.app.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  return { ...created, dataDir }
}

/** 同一 dataDir 上再开一个实例（验证老库迁移），关闭后由调用方清理 */
export async function reopenApp(dataDir: string, overrides: Parameters<typeof createApp>[0] = {}): Promise<TestApp> {
  const created = await createApp({ dataDir, port: 0, ...overrides })
  token = created.ctx.apiToken
  cleanups.push(async () => {
    await created.app.close()
  })
  return { ...created, dataDir }
}

export function currentToken(): string {
  return token
}

export type TestMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

export interface InjectOptions {
  method?: TestMethod
  url: string
  payload?: unknown
  headers?: Record<string, string>
}

export function inject(app: FastifyInstance, options: InjectOptions) {
  return app.inject({
    method: options.method ?? 'GET',
    url: options.url,
    ...(options.payload === undefined ? {} : { payload: options.payload as object }),
    headers: { 'x-api-token': token, ...(options.headers ?? {}) },
  })
}

/** mock 扫码登录 */
export async function login(app: FastifyInstance): Promise<void> {
  const started = await inject(app, { method: 'POST', url: '/api/auth/qr', payload: {} })
  const qr = started.json<{ challengeId: string }>()
  await inject(app, { method: 'POST', url: `/api/auth/qr/${qr.challengeId}/confirm`, payload: {} })
  await inject(app, { method: 'GET', url: `/api/auth/qr/${qr.challengeId}` })
}

export async function cleanupAll(): Promise<void> {
  while (cleanups.length) await cleanups.pop()?.()
}
