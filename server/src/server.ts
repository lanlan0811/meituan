import Fastify from 'fastify'
import cors from '@fastify/cors'
import type { FastifyInstance } from 'fastify'
import { loadConfig, type ServerConfig } from './config'
import { Db } from './db'
import { Snapshots } from './snapshots'
import { SessionStore } from './auth/session'
import { createAuthProvider } from './auth'
import { SyncService } from './sync'
import { registerRoutes, type ApiDeps } from './api'
import { ApiError, isApiError } from './api-error'
import { seedMockSnapshots } from './seed'
import { SettingsStore } from './settings'
import { ensureApiToken, registerApiSecurity } from './security'
import { WriteService } from './writes/service'
import type { AuthProvider } from './auth/provider'

export interface AppContext extends ApiDeps {
  provider: AuthProvider
  /** 本地 API 令牌（渲染层经 Electron IPC / dev-preview meta 获取，脚本读数据目录里的文件） */
  apiToken: string
}

export interface CreatedApp {
  app: FastifyInstance
  ctx: AppContext
}

export async function createApp(overrides: Partial<ServerConfig> = {}): Promise<CreatedApp> {
  const config = loadConfig(overrides)
  const db = new Db(config.dataDir)
  const snapshots = new Snapshots(db)
  const session = new SessionStore(db)
  const provider = createAuthProvider(config)
  const settings = new SettingsStore(db, snapshots)
  const writes = new WriteService({
    config,
    db,
    snapshots,
    session,
    provider,
    settings,
    onRealWrite: (module) => {
      // 真实写成功后做一次对账同步：失败/正在同步都不影响已经提交成功的结果
      try {
        sync.start([module])
      } catch {
        // SYNC_IN_PROGRESS：忽略
      }
    },
  })
  const sync = new SyncService({
    config,
    db,
    snapshots,
    session,
    provider,
    // mock 同步重新 seed 后重放仍生效的业务修改
    onMockSeeded: () => {
      writes.reapplyMockJournal()
    },
  })

  // mock 数据源：首次启动自动灌一份演示快照，登录后即可看到完整界面
  if (config.dataSource === 'mock' && !snapshots.get('stores')) {
    seedMockSnapshots(snapshots)
  }

  // 真实通道：本机还留着有效登录 Cookie（edper）就直接认为已登录，不必每次启动都重新扫码
  // 测试环境不碰真实浏览器，避免拖慢/污染单测
  if (config.dataSource === 'merchant-web' && process.env.NODE_ENV !== 'test') {
    try {
      const valid = await provider.verifySession?.()
      if (valid) session.login({ name: '美团经营宝', storeCount: 0 })
    } catch {
      // 浏览器起不来就保持未登录，前端会显示登录页
    }
  }

  const app = Fastify({ logger: false, bodyLimit: 1_000_000 })
  await app.register(cors, { origin: config.allowedOrigins })

  // 安全守卫：Host 回环校验 + Origin 白名单 + 接口令牌（必须在业务路由之前注册）
  const apiToken = ensureApiToken(config.dataDir)
  registerApiSecurity(app, { token: apiToken, allowedOrigins: config.allowedOrigins })

  registerRoutes(app, { config, db, snapshots, session, provider, sync, settings, writes })

  app.setErrorHandler((error, _request, reply) => {
    if (isApiError(error)) {
      return reply.code(error.status).send({
        error: { code: error.code, message: error.message, detail: error.detail },
      })
    }
    const known = error as { statusCode?: number; validation?: unknown; message?: string }
    if (known.validation || known.statusCode === 400) {
      return reply.code(400).send({ error: { code: 'BAD_REQUEST', message: '请求参数不合法' } })
    }
    if (known.statusCode === 415) {
      return reply.code(415).send({ error: { code: 'BAD_REQUEST', message: '请求体需要是 JSON' } })
    }
    const raw = error instanceof Error ? error.message : '服务器内部错误'
    return reply.code(known.statusCode ?? 500).send({
      error: {
        code: known.statusCode && known.statusCode < 500 ? 'BAD_REQUEST' : 'INTERNAL',
        // Playwright 的启动失败日志可能上千行，直接回给前端会把页面撑爆，只留首行关键信息
        message: raw.length > 240 ? `${raw.slice(0, 240)}…` : raw,
      },
    })
  })

  app.addHook('onClose', async () => {
    db.close()
  })

  const ctx: AppContext = { config, db, snapshots, session, provider, sync, settings, writes, apiToken }
  return { app, ctx }
}

export { ApiError }
export type { ServerConfig }
