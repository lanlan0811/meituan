import { randomUUID } from 'node:crypto'
import type {
  DataSource,
  MutationRecord,
  MutationStatus,
  MutationsResponse,
  UndoResponse,
  WriteCapabilitiesResponse,
  WriteKind,
  WriteModule,
  WriteOpId,
  WriteResponse,
} from '../../../shared/domain'
import type { AuthProvider } from '../auth/provider'
import type { SessionStore } from '../auth/session'
import { ApiError } from '../api-error'
import type { ServerConfig } from '../config'
import type { Db, MutationRow } from '../db'
import { logLine } from '../logs'
import type { SettingsStore } from '../settings'
import type { SnapshotKey, Snapshots } from '../snapshots'
import { unrecordedReason, writeEndpoint } from './merchant'
import { buildCapabilities, findWriteOp } from './registry'
import { planReply } from './reviews'
import type { SnapshotPatch, WriteContext, WriteOpDefinition, WritePlan } from './types'
import { describeError } from './util'

export interface WriteServiceDeps {
  config: ServerConfig
  db: Db
  snapshots: Snapshots
  session: SessionStore
  provider: AuthProvider
  settings: SettingsStore
  /** 真实写成功后做一次对账同步（由 server.ts 注入，避免写服务直接依赖 SyncService） */
  onRealWrite?: (module: WriteModule) => void
}

interface UndoState {
  undoable: boolean
  reason?: string
}

interface StoredPatchSide {
  key: SnapshotKey
  value: unknown
}

/**
 * 业务修改的唯一下口：串行队列 + 补丁落库 + 审计 + 撤销。
 *
 * 队列不拒绝：一次失败不能把后面的写操作堵死（用户双击/连续改价很常见）。
 */
export class WriteService {
  private chain: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: WriteServiceDeps) {}

  private ctx(): WriteContext {
    const { config, snapshots, settings, session, provider } = this.deps
    return { config, snapshots, settings, session, provider }
  }

  capabilities(): WriteCapabilitiesResponse {
    return buildCapabilities(this.ctx())
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task, task)
    this.chain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async execute(opId: string, input: unknown): Promise<WriteResponse> {
    const def = findWriteOp(opId)
    if (!def) throw new ApiError('BAD_REQUEST', `未知写操作：${opId}`)
    const parsed = def.schema.safeParse(input ?? {})
    if (!parsed.success) {
      throw new ApiError('BAD_REQUEST', firstIssue(parsed.error))
    }
    return this.enqueue(() => this.run(def, parsed.data))
  }

  private async run(def: WriteOpDefinition, input: unknown): Promise<WriteResponse> {
    const dataSource = this.deps.config.dataSource
    const real = dataSource === 'merchant-web' && def.kind === 'upstream'
    const ctx = this.ctx()

    if (real) {
      // 未录制的端点先拒：不产生审计（因为根本没提交）
      if (!writeEndpoint(def.id)) throw new ApiError('NOT_SUPPORTED', unrecordedReason(def.id))
      const blocked = def.disabledReason?.(ctx)
      if (blocked) throw new ApiError('NOT_SUPPORTED', blocked)
      if (!this.deps.session.isActive()) {
        throw new ApiError('NEEDS_REAUTH', '经营宝登录已失效，请重新登录后再提交')
      }
    }

    // 真实批量回复：逐条提交、逐条审计、失败即停
    if (real && def.id === 'review.batch-reply') {
      return this.runRealBatch(def, input as { reviewIds: string[]; text: string })
    }

    const plan = await def.plan(ctx, input)

    if (real) {
      try {
        await def.submit?.(ctx, input)
      } catch (error) {
        logLine('error', '真实写操作失败', { op: def.id, message: describeError(error) })
        this.record(def, plan, dataSource, 'failed', describeError(error))
        throw new ApiError('UPSTREAM_FAILED', `上游提交失败：${describeError(error)}`)
      }
      this.applyPatches(plan.patches)
      const row = this.record(def, plan, dataSource, 'applied')
      const record = this.toRecord(row, this.undoStates())
      logLine('info', '真实写操作成功', { op: def.id, id: record.id, summary: plan.summary })
      this.afterSuccess(def, input)
      this.deps.onRealWrite?.(def.module)
      return { records: [record] }
    }

    this.applyPatches(plan.patches)
    const row = this.record(def, plan, dataSource, 'applied')
    const record = this.toRecord(row, this.undoStates())
    logLine('info', '模拟写操作', { op: def.id, id: record.id, summary: plan.summary })
    this.afterSuccess(def, input)
    return { records: [record] }
  }

  private async runRealBatch(
    def: WriteOpDefinition,
    input: { reviewIds: string[]; text: string },
  ): Promise<WriteResponse> {
    const records: MutationRecord[] = []
    const failed: Array<{ reviewId: string; error: string }> = []
    const succeeded: string[] = []

    for (const reviewId of input.reviewIds) {
      let plan: WritePlan
      try {
        plan = planReply(this.ctx(), { reviewId, text: input.text })
      } catch (error) {
        if (error instanceof ApiError && (error.code === 'CONFLICT' || error.code === 'BAD_REQUEST')) {
          failed.push({ reviewId, error: error.message })
          continue
        }
        throw error
      }
      try {
        await def.submit?.(this.ctx(), { reviewId, text: input.text })
      } catch (error) {
        const row = this.record(def, plan, 'merchant-web', 'failed', describeError(error))
        failed.push({ reviewId, error: describeError(error) })
        records.push(this.toRecord(row, this.undoStates()))
        break
      }
      this.applyPatches(plan.patches)
      this.deps.settings.removeDraft(reviewId)
      succeeded.push(reviewId)
      records.push(this.toRecord(this.record(def, plan, 'merchant-web', 'applied'), this.undoStates()))
    }

    this.deps.onRealWrite?.(def.module)
    return { records, result: { succeeded, failed } }
  }

  history(query: { limit?: number; module?: string; status?: string } = {}): MutationsResponse {
    const rows = this.deps.db.listMutations(query)
    const states = this.undoStates()
    const items = rows.map((row) => this.toRecord(row, states))
    return { items, undoableCount: items.filter((item) => item.undoable).length }
  }

  undo(id: string): UndoResponse {
    const row = this.deps.db.getMutation(id)
    if (!row) throw new ApiError('BAD_REQUEST', '操作记录不存在')
    if (row.dataSource !== 'mock' || !row.reversible) {
      throw new ApiError('IRREVERSIBLE', '真实通道的操作不可撤销：提交到美团后无法回滚')
    }
    if (row.status !== 'applied') {
      throw new ApiError(
        'CONFLICT',
        row.status === 'undone' ? '这条操作已经撤销过了' : '这条操作没有生效，无需撤销',
      )
    }

    const state = this.undoStates().get(id)
    if (!state?.undoable) {
      throw new ApiError('CONFLICT', state?.reason ?? '当前数据已经变化，无法撤销')
    }

    const patches = parsePatches(row)
    for (const patch of patches) {
      this.deps.snapshots.put(patch.key, patch.before as never)
    }
    this.deps.db.setMutationStatus(id, 'undone')

    const undoId = randomUUID()
    this.deps.db.insertMutation({
      id: undoId,
      at: new Date().toISOString(),
      op: 'system.undo',
      module: row.module,
      label: '撤销',
      target: row.label,
      summary: `撤销「${row.summary}」`,
      dataSource: 'mock',
      kind: row.kind,
      status: 'applied',
      reversible: false,
      undoOf: id,
    })

    logLine('info', '撤销操作', { id: undoId, undoOf: id, summary: row.summary })

    const states = this.undoStates()
    const original = this.deps.db.getMutation(id)
    const created = this.deps.db.getMutation(undoId)
    if (!original || !created) throw new Error('撤销记录写入失败')
    return { record: this.toRecord(created, states), original: this.toRecord(original, states) }
  }

  /** mock 同步：seed 之后按时间顺序重放仍 applied 的业务修改，避免同步冲掉用户改动 */
  reapplyMockJournal(): number {
    const applied = this.deps.db.listAppliedMutations('mock')
    let count = 0
    for (const row of applied) {
      if (!row.reversible) continue
      const patches = parsePatches(row)
      if (!patches.length) continue
      for (const patch of patches) {
        this.deps.snapshots.put(patch.key, patch.after as never)
      }
      count += 1
    }
    return count
  }

  clearHistory(): void {
    this.deps.db.clearMutations()
  }

  private applyPatches(patches: SnapshotPatch[]): void {
    for (const patch of patches) {
      this.deps.snapshots.put(patch.key, patch.after as never)
    }
  }

  private record(
    def: WriteOpDefinition,
    plan: WritePlan,
    dataSource: DataSource,
    status: MutationStatus,
    error?: string,
  ): MutationRow {
    const id = randomUUID()
    const at = new Date().toISOString()
    const sides = (value: 'before' | 'after'): StoredPatchSide[] =>
      plan.patches.map((patch) => ({ key: patch.key, value: patch[value] }))

    this.deps.db.insertMutation({
      id,
      at,
      op: def.id,
      module: def.module,
      label: def.label,
      target: plan.target,
      summary: plan.summary,
      dataSource,
      kind: def.kind,
      status,
      reversible: dataSource === 'mock',
      patchesBefore: JSON.stringify(sides('before')),
      patchesAfter: JSON.stringify(sides('after')),
      error,
    })
    const row = this.deps.db.getMutation(id)
    if (!row) throw new Error('操作记录写入失败')
    return row
  }

  /** 每条记录是否可撤销：它必须是相关快照 key 的最后写入者，且当前值仍等于 after */
  private undoStates(): Map<string, UndoState> {
    const states = new Map<string, UndoState>()
    const applied = this.deps.db.listAppliedMutations('mock')
    const lastWriter = new Map<string, string>()

    for (const row of applied) {
      if (!row.reversible) continue
      const patches = parsePatches(row)
      if (!patches.length) continue
      for (const patch of patches) lastWriter.set(patch.key, row.id)
    }

    for (const row of applied) {
      if (!row.reversible) continue
      const patches = parsePatches(row)
      if (!patches.length) continue
      if (patches.some((patch) => lastWriter.get(patch.key) !== row.id)) {
        states.set(row.id, {
          undoable: false,
          reason: '这条操作之后又有新的修改，请先撤销后面的操作',
        })
        continue
      }
      const drifted = patches.find((patch) => !sameJson(this.currentValue(patch.key), patch.after))
      if (drifted) {
        states.set(row.id, {
          undoable: false,
          reason: '当前数据已经变化（可能重新同步过），无法撤销',
        })
        continue
      }
      states.set(row.id, { undoable: true })
    }
    return states
  }

  private currentValue(key: SnapshotKey): unknown {
    return this.deps.snapshots.get(key)?.value
  }

  private toRecord(row: MutationRow, states: Map<string, UndoState>): MutationRecord {
    const state = states.get(row.id)
    const undoable = Boolean(row.reversible && row.status === 'applied' && state?.undoable)
    return {
      id: row.id,
      at: row.at,
      op: row.op as WriteOpId,
      module: row.module,
      label: row.label,
      target: row.target,
      summary: row.summary,
      dataSource: row.dataSource as DataSource,
      kind: row.kind as WriteKind,
      status: row.status as MutationStatus,
      reversible: row.reversible,
      undoable,
      undoBlockedReason:
        row.status === 'applied' && row.reversible && !undoable ? state?.reason : undefined,
      undoOf: row.undoOf,
      error: row.error,
    }
  }

  /** 回复成功后的本地副作用：删掉该评价的草稿（草稿不参与业务补丁） */
  private afterSuccess(def: WriteOpDefinition, input: unknown): void {
    if (def.id === 'review.reply') {
      const reviewId = (input as { reviewId?: string }).reviewId
      if (reviewId) this.deps.settings.removeDraft(reviewId)
    }
    if (def.id === 'review.batch-reply') {
      for (const reviewId of (input as { reviewIds?: string[] }).reviewIds ?? []) {
        this.deps.settings.removeDraft(reviewId)
      }
    }
  }
}

function parsePatches(row: MutationRow): SnapshotPatch[] {
  let before: StoredPatchSide[] = []
  let after: StoredPatchSide[] = []
  try {
    before = row.patchesBefore ? (JSON.parse(row.patchesBefore) as StoredPatchSide[]) : []
    after = row.patchesAfter ? (JSON.parse(row.patchesAfter) as StoredPatchSide[]) : []
  } catch {
    return []
  }
  const afterMap = new Map(after.map((item) => [item.key, item.value]))
  return before.map((item) => ({ key: item.key, before: item.value, after: afterMap.get(item.key) }))
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function firstIssue(error: { issues: Array<{ path: Array<string | number>; message: string }> }): string {
  const issue = error.issues[0]
  if (!issue) return '参数不合法'
  const field = issue.path.length ? issue.path.join('.') : ''
  return field ? `参数 ${field} 不合法：${issue.message}` : issue.message
}
