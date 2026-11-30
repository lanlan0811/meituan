import { randomUUID } from 'node:crypto'
import type { SyncModuleResult, SyncRunResponse } from '../../shared/domain'
import { ApiError } from './api-error'
import type { ServerConfig } from './config'
import { nowIso } from './config'
import type { Db } from './db'
import type { SessionStore } from './auth/session'
import type { Snapshots } from './snapshots'
import { seedMockSnapshots } from './seed'

export const SYNC_MODULES = ['stores', 'overview', 'trend', 'schedule', 'reviews', 'products', 'prices'] as const
export type SyncModule = (typeof SYNC_MODULES)[number]

interface SyncDeps {
  config: ServerConfig
  db: Db
  snapshots: Snapshots
  session: SessionStore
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

  private async execute(modules: SyncModule[], runId: string): Promise<SyncModuleResult[]> {
    if (this.deps.config.dataSource === 'mock') {
      seedMockSnapshots(this.deps.snapshots)
      return modules.map((module) => ({ module, status: 'done' as const, rawCount: 0 }))
    }

    // merchant-web：采集器还没接入（M0 之后补），这里明确失败而不是静默造数据
    void runId
    return modules.map((module) => ({
      module,
      status: 'failed' as const,
      rawCount: 0,
      error: `${module}：经营宝采集器尚未接入（M0 联调后补齐）`,
    }))
  }
}
