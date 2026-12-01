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
import type { AuthProvider } from './auth/provider'

export interface AppContext extends ApiDeps {
  provider: AuthProvider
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
  const sync = new SyncService({ config, db, snapshots, session, provider })

  // mock 数据源：首次启动自动灌一份演示快照，登录后即可看到完整界面
  if (config.dataSource === 'mock' && !snapshots.get('stores')) {
    seedMockSnapshots(snapshots)
  }

  // 真实通道：如果本机还留着有效登录态（profile/storageState 的 edper），启动即为已登录
  // 测试环境不碰真实浏览器，避免拖慢/污染单测
  if (config.dataSource === 'merchant-web' && process.env.NODE_ENV !== 'test') {
    try {
      const page = await provider.ensureReady?.()
      if (page && /e\.dianping\.com\/app\/merchant-platform/.test(page.url())) {
        session.login({ name: '美团经营宝', storeCount: 0 })
      }
    } catch {
      // 没登录/浏览器起不来就保持未登录，前端会显示登录页
    }
  }

  const app = Fastify({ logger: false, bodyLimit: 1_000_000 })
  await app.register(cors, { origin: config.allowedOrigins })

  registerRoutes(app, { config, db, snapshots, session, provider, sync })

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

  const ctx: AppContext = { config, db, snapshots, session, provider, sync }
  return { app, ctx }
}

export { ApiError }
export type { ServerConfig }
