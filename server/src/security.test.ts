import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, type CreatedApp } from './server'
import { API_TOKEN_FILE, ensureApiToken, isAllowedOrigin, isLoopbackHost, tokenMatches } from './security'

/**
 * 本地 API 的安全边界：后端握着真实经营宝会话，跑在 127.0.0.1 上，
 * 任何本机网页/进程都能连它，所以这三条必须钉住：
 * Host 回环校验、Origin 白名单、接口令牌。
 */

const cleanups: Array<() => Promise<void>> = []

async function makeApp(): Promise<CreatedApp & { dataDir: string }> {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'dental-ops-security-'))
  const created = await createApp({ dataDir, port: 0 })
  cleanups.push(async () => {
    await created.app.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  return { ...created, dataDir }
}

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()?.()
})

describe('接口令牌', () => {
  it('没有令牌的数据接口返回 401 UNAUTHORIZED', async () => {
    const { app } = await makeApp()
    const blocked = await app.inject({ method: 'GET', url: '/api/auth/session' })
    expect(blocked.statusCode).toBe(401)
    expect(blocked.json<{ error: { code: string } }>().error.code).toBe('UNAUTHORIZED')
  })

  it('带正确令牌可以访问，错误令牌仍然 401', async () => {
    const { app, ctx } = await makeApp()

    const ok = await app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: { 'x-api-token': ctx.apiToken },
    })
    expect(ok.statusCode).toBe(200)

    const wrong = await app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: { 'x-api-token': 'not-the-token' },
    })
    expect(wrong.statusCode).toBe(401)
  })

  it('EventSource 拿不到请求头，所以也支持 ?token=（其它请求头通道都验过）', async () => {
    const { app, ctx } = await makeApp()
    const viaQuery = await app.inject({ method: 'GET', url: `/api/auth/session?token=${ctx.apiToken}` })
    expect(viaQuery.statusCode).toBe(200)

    const viaBearer = await app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: { authorization: `Bearer ${ctx.apiToken}` },
    })
    expect(viaBearer.statusCode).toBe(200)
  })

  it('POST 类改状态接口同样要令牌（防止本机别的程序顺手触发同步/登出）', async () => {
    const { app } = await makeApp()
    const noToken = await app.inject({ method: 'POST', url: '/api/auth/logout', payload: {} })
    expect(noToken.statusCode).toBe(401)
    expect(noToken.json<{ error: { code: string } }>().error.code).toBe('UNAUTHORIZED')
  })

  it('/api/health 免令牌（验收脚本用它判断后端是否起来了）', async () => {
    const { app } = await makeApp()
    const health = await app.inject({ method: 'GET', url: '/api/health' })
    expect(health.statusCode).toBe(200)
    expect(health.json<{ ok: boolean }>().ok).toBe(true)
  })
})

describe('Origin 与 Host 校验', () => {
  it('白名单外的 Origin 一律 403，即使带了正确令牌', async () => {
    const { app, ctx } = await makeApp()
    const blocked = await app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: { 'x-api-token': ctx.apiToken, origin: 'https://evil.example.com' },
    })
    expect(blocked.statusCode).toBe(403)
    expect(blocked.json<{ error: { code: string } }>().error.code).toBe('BAD_ORIGIN')
  })

  it('白名单内的 Origin（桌面 app://local / dev 预览）放行', async () => {
    const { app, ctx } = await makeApp()
    for (const origin of ['app://local', 'http://localhost:5173', 'http://127.0.0.1:4173']) {
      const ok = await app.inject({
        method: 'GET',
        url: '/api/auth/session',
        headers: { 'x-api-token': ctx.apiToken, origin },
      })
      expect(ok.statusCode, origin).toBe(200)
    }
  })

  it('/api/events 不再把任意 origin 回显回去（原来等于给跨站开了读会话的口子）', async () => {
    const { app, ctx } = await makeApp()
    const blocked = await app.inject({
      method: 'GET',
      url: `/api/events?token=${ctx.apiToken}`,
      headers: { origin: 'https://evil.example.com' },
    })
    expect(blocked.statusCode).toBe(403)
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('非回环 Host 被拒（DNS rebinding：外部域名解析到 127.0.0.1）', async () => {
    const { app, ctx } = await makeApp()
    const blocked = await app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: { 'x-api-token': ctx.apiToken, host: 'attacker.example.com:8787' },
    })
    expect(blocked.statusCode).toBe(403)
    expect(blocked.json<{ error: { code: string } }>().error.code).toBe('BAD_HOST')
  })
})

describe('令牌本身', () => {
  it('同一数据目录复用同一个令牌，文件落盘且足够长', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'dental-ops-token-'))
    try {
      const first = ensureApiToken(dataDir)
      const second = ensureApiToken(dataDir)
      expect(first).toBe(second)
      expect(first.length).toBeGreaterThanOrEqual(32)
      expect(readFileSync(path.join(dataDir, API_TOKEN_FILE), 'utf8').trim()).toBe(first)
    } finally {
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('API_TOKEN 环境变量可覆盖（测试/CI 用）', () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), 'dental-ops-token-'))
    try {
      expect(ensureApiToken(dataDir, 'fixed-token-for-tests')).toBe('fixed-token-for-tests')
    } finally {
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('定长比较：长度不同/空值都不匹配', () => {
    expect(tokenMatches('abc', 'abc')).toBe(true)
    expect(tokenMatches('abc', 'abcd')).toBe(false)
    expect(tokenMatches('abc', '')).toBe(false)
    expect(tokenMatches('abc', undefined)).toBe(false)
    expect(tokenMatches('', '')).toBe(false)
  })

  it('Host / Origin 判定的边界情况', () => {
    expect(isLoopbackHost('127.0.0.1:8787')).toBe(true)
    expect(isLoopbackHost('localhost:5173')).toBe(true)
    expect(isLoopbackHost('[::1]:8787')).toBe(true)
    expect(isLoopbackHost(undefined)).toBe(true)
    expect(isLoopbackHost('evil.example.com:8787')).toBe(false)
    expect(isLoopbackHost('127.0.0.1.nip.io:8787')).toBe(false)

    const allowed = ['app://local', 'http://localhost:5173']
    expect(isAllowedOrigin(undefined, allowed)).toBe(true)
    expect(isAllowedOrigin('app://local', allowed)).toBe(true)
    expect(isAllowedOrigin('https://evil.example.com', allowed)).toBe(false)
  })
})
