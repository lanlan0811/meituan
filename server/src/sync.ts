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
import { getCollector } from './collectors/registry'
import type { Collector, CollectorContext, CollectorOutput } from './collectors/types'

export const SYNC_MODULES = ['stores', 'overview', 'trend', 'schedule', 'reviews', 'products', 'prices'] as const
export type SyncModule = (typeof SYNC_MODULES)[number]

interface SyncDeps {
  config: ServerConfig
  db: Db
  snapshots: Snapshots
  session: SessionStore
  provider: AuthProvider
  /** 测试注入用；生产走 registry */
  collectors?: (module: SyncModule) => Collector | undefined
}

/** 采集编排：v1 只有 mock 数据源会真正产出数据；经营宝采集器在 M0 之后补 */
export class SyncService {
  private running: string | null = null

  constructor(private readonly deps: SyncDeps) {}

  isRunning(): boolean {
    return this.running !== null
  }

  async run(modules: SyncModule[] = [...SYNC_MODULES]): Promise<SyncRunResponse> {
    if (this.running) throw new ApiError('SYNC_IN_PROGRESS', '已有同步任务在执行')
    const id = randomUUID()
    const startedAt = nowIso()
    this.running = id
    this.deps.db.insertSyncRun({ id, startedAt, status: 'running', modules: JSON.stringify(modules) })

    try {
      const results = await this.execute(modules, id)
      const failed = results.some((item) => item.status === 'failed')
      this.deps.db.updateSyncRun(id, {
        status: failed ? 'failed' : 'done',
        finishedAt: nowIso(),
        modules: JSON.stringify(results),
        error: results.filter((item) => item.error).map((item) => item.error).join('; ') || undefined,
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

  /** 后台跑，立刻返回 runId（POST /api/sync 用） */
  start(modules: SyncModule[] = [...SYNC_MODULES]): SyncRunResponse {
    if (this.running) throw new ApiError('SYNC_IN_PROGRESS', '已有同步任务在执行')
    const id = randomUUID()
    const startedAt = nowIso()
    this.deps.db.insertSyncRun({ id, startedAt, status: 'running', modules: JSON.stringify(modules) })
    void this.execute(modules, id)
      .then((results) => {
        const failed = results.some((item) => item.status === 'failed')
        this.deps.db.updateSyncRun(id, {
          status: failed ? 'failed' : 'done',
          finishedAt: nowIso(),
          modules: JSON.stringify(results),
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
    return { runId: id, status: 'running', startedAt, modules: modules.map((module) => ({ module, status: 'skipped', rawCount: 0 })) }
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
      return modules.map((module) => ({ module, status: 'done' as const, rawCount: 0 }))
    }

    if (!this.deps.session.isActive()) {
      throw new ApiError('NEEDS_REAUTH', '经营宝未登录或会话失效，无法采集')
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
        results.push({
          module,
          status: 'failed',
          rawCount: 0,
          error: `${module}：采集器未实现（先 pnpm probe:merchant 抓一次真实接口，见 docs/merchant-map.md）`,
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
