import { randomUUID } from 'node:crypto'
import type { SyncModuleResult, SyncRunResponse } from '../../shared/domain'
import { ApiError } from './api-error'
import type { ServerConfig } from './config'
import { nowIso } from './config'
import type { Db } from './db'
import type { AuthProvider } from './auth/provider'
import type { SessionStore } from './auth/session'
import type { Snapshots } from './snapshots'
import { seedMockSnapshots } from './seed'
import { logLine } from './logs'
import { getCollector } from './collectors/registry'
import type { Collector, CollectorContext, CollectorOutput } from './collectors/types'

export const SYNC_MODULES = ['stores', 'overview', 'trend', 'schedule', 'reviews', 'products', 'prices'] as const

/**
 * 默认同步模块 = 已实现的模块。
 * 未实现的（schedule / prices）只在显式指定时返回 skipped，
 * 不再出现在每次同步结果里，避免界面弹「尚未接入，已跳过」。
 */
export function defaultSyncModules(implemented: SyncModule[]): SyncModule[] {
  return SYNC_MODULES.filter((module) => implemented.includes(module))
}
export type SyncModule = (typeof SYNC_MODULES)[number]

interface SyncDeps {
  config: ServerConfig
  db: Db
  snapshots: Snapshots
  session: SessionStore
  provider: AuthProvider
  /** 测试注入用；生产走 registry */
  collectors?: (module: SyncModule) => Collector | undefined
  /** mock 重新 seed 之后立刻回调（用于重放仍生效的业务修改，避免同步冲掉用户改动） */
  onMockSeeded?: () => void
}

/** 采集编排：v1 只有 mock 数据源会真正产出数据；经营宝采集器在 M0 之后补 */
export class SyncService {
  private running: string | null = null

  constructor(private readonly deps: SyncDeps) {}

  isRunning(): boolean {
    return this.running !== null
  }

  async run(modules?: SyncModule[]): Promise<SyncRunResponse> {
    if (this.running) throw new ApiError('SYNC_IN_PROGRESS', '已有同步任务在执行')
    const targets = modules ?? this.resolveDefaultModules()
    const id = randomUUID()
    const startedAt = nowIso()
    this.running = id
    this.deps.db.insertSyncRun({ id, startedAt, status: 'running', modules: JSON.stringify(targets) })

    try {
      const results = await this.execute(targets, id)
      const failed = results.some((item) => item.status === 'failed')
      this.deps.db.updateSyncRun(id, {
        status: failed ? 'failed' : 'done',
        finishedAt: nowIso(),
        modules: JSON.stringify(results),
        error: results.filter((item) => item.error).map((item) => item.error).join('; ') || undefined,
      })
      logLine(failed ? 'warn' : 'info', '同步结束', {
        runId: id,
        modules: results.map((item) => `${item.module}:${item.status}`),
        errors: results.map((item) => item.error).filter(Boolean),
      })
      return {
        runId: id,
        status: failed ? 'failed' : 'done',
        startedAt,
        finishedAt: nowIso(),
        modules: results,
      }
    } catch (error) {
      this.deps.db.updateSyncRun(id, {
        status: 'failed',
        finishedAt: nowIso(),
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    } finally {
      this.running = null
    }
  }

  /** 默认只跑已实现的模块；未接入的 schedule / prices 不再出现在每次同步里 */
  private resolveDefaultModules(): SyncModule[] {
    const implemented = SYNC_MODULES.filter((module) => {
      const collector = this.deps.collectors?.(module) ?? getCollector(module)
      return Boolean(collector?.implemented)
    })
    return defaultSyncModules(implemented)
  }

  /** 后台跑，立刻返回 runId（POST /api/sync 用） */
  start(modules?: SyncModule[]): SyncRunResponse {
    if (this.running) throw new ApiError('SYNC_IN_PROGRESS', '已有同步任务在执行')
    const targets = modules ?? this.resolveDefaultModules()
    const id = randomUUID()
    const startedAt = nowIso()
    this.deps.db.insertSyncRun({ id, startedAt, status: 'running', modules: JSON.stringify(targets) })
    void this.execute(targets, id)
      .then((results) => {
        const failed = results.some((item) => item.status === 'failed')
        this.deps.db.updateSyncRun(id, {
          status: failed ? 'failed' : 'done',
          finishedAt: nowIso(),
          modules: JSON.stringify(results),
        })
        logLine(failed ? 'warn' : 'info', '后台同步结束', {
          runId: id,
          modules: results.map((item) => `${item.module}:${item.status}`),
          errors: results.map((item) => item.error).filter(Boolean),
        })
      })
      .catch((error: unknown) => {
        this.deps.db.updateSyncRun(id, {
          status: 'failed',
          finishedAt: nowIso(),
          error: error instanceof Error ? error.message : String(error),
        })
      })
      .finally(() => {
        this.running = null
      })
    return { runId: id, status: 'running', startedAt, modules: targets.map((module) => ({ module, status: 'skipped' as const, rawCount: 0 })) }
  }

  get(runId: string): SyncRunResponse | null {
    const row = this.deps.db.getSyncRun(runId)
    if (!row) return null
    return {
      runId: row.id,
      status: row.status as SyncRunResponse['status'],
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
      modules: JSON.parse(row.modules) as SyncModuleResult[],
    }
  }

  private async collectWithRetry(
    collector: Collector,
    context: CollectorContext,
    attempts = 2,
  ): Promise<{ output: CollectorOutput; attempts: number }> {
    let lastError: unknown
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return { output: await collector.collect(context), attempts: attempt }
      } catch (error) {
        lastError = error
        if (attempt < attempts) {
          await new Promise((resolve) => setTimeout(resolve, 300 * attempt))
        }
      }
    }
    throw lastError
  }

  private async execute(modules: SyncModule[], runId: string): Promise<SyncModuleResult[]> {
    if (this.deps.config.dataSource === 'mock') {
      seedMockSnapshots(this.deps.snapshots)
      // 重新 seed 会把快照打回演示数据；立刻按时间顺序重放仍 applied 的业务修改
      this.deps.onMockSeeded?.()
      return modules.map((module) => ({ module, status: 'done' as const, rawCount: 0 }))
    }

    if (!this.deps.session.isActive()) {
      // 会话被误判失效时先自愈：Cookie 还在就不该逼用户重新登录
      const stillValid = await this.deps.provider.verifySession?.().catch(() => false)
      if (stillValid) {
        this.deps.session.login(this.deps.session.account() ?? { name: '美团经营宝', storeCount: 0 })
      } else {
        throw new ApiError('NEEDS_REAUTH', '经营宝未登录或会话失效，请重新登录后再同步')
      }
    }

    const page = (await this.deps.provider.ensureReady?.()) ?? (await this.deps.provider.page?.())
    if (!page) {
      return modules.map((module) => ({
        module,
        status: 'failed' as const,
        rawCount: 0,
        error: `${module}：浏览器上下文不可用（真实通道未启动）`,
      }))
    }

    const results: SyncModuleResult[] = []
    for (const module of modules) {
      const collector = this.deps.collectors?.(module) ?? getCollector(module)
      if (!collector || !collector.implemented) {
        // 未接入的模块是「跳过」，不是失败：否则整次同步会被判 failed，
        // 界面就报「最近一次同步失败」，把真正成功的数据也一起否定了
        results.push({
          module,
          status: 'skipped',
          rawCount: 0,
          warnings: [`${module}：该模块尚未接入，已跳过`],
        })
        continue
      }

      try {
        const { output, attempts } = await this.collectWithRetry(collector, { page, module, now: new Date() })
        const warnings = [...output.warnings]
        if (attempts > 1) warnings.push(`${module}：第 ${attempts} 次尝试才成功（已自动重试）`)

        for (const snapshot of output.snapshots) {
          this.deps.snapshots.put(
            snapshot.key,
            snapshot.value as never,
            output.raw[0]?.collectedAt ?? new Date().toISOString(),
          )
        }

        for (const raw of output.raw) {
          const previousHash = this.deps.db.latestSchemaHashForUrl(module, raw.url)
          this.deps.db.insertRawPayload({
            id: randomUUID(),
            syncRunId: runId,
            module,
            url: raw.url,
            collectedAt: raw.collectedAt,
            body: raw.body,
            sha256: raw.sha256,
            schemaHash: raw.schemaHash,
          })
          if (previousHash && previousHash !== raw.schemaHash) {
            warnings.push(
              `${module}：接口结构可能改版（schemaHash ${previousHash.slice(0, 8)} → ${raw.schemaHash.slice(0, 8)}）`,
            )
          }
        }

        results.push({ module, status: 'done', rawCount: output.raw.length, warnings })
      } catch (error) {
        results.push({
          module,
          status: 'failed',
          rawCount: 0,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return results
  }
}
