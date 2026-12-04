import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import type { DatabaseSync as SqliteDatabase } from 'node:sqlite'

// 用 require 拿内置 sqlite：Vite/Vitest 会把静态 `import 'node:sqlite'` 当成外部依赖解析失败
// （名字不能叫 require：打包后的 bundle 会在顶层注入一份全局 require）
const sqliteRequire = createRequire(import.meta.url)
const { DatabaseSync } = sqliteRequire('node:sqlite') as typeof import('node:sqlite')

/**
 * 轻量存储：v1 用「模块快照」而不是把每个业务实体拆表。
 *
 * 原因：经营宝真实字段要等 M0 抓包后才确定，先按模块快照落库可以避免
 * 对着假设的 schema 建 15 张表；归一化在拿到真实响应后再做（快照里保留原始 JSON）。
 */
export class Db {
  readonly file: string
  private readonly sqlite: SqliteDatabase

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true })
    this.file = path.join(dataDir, 'app.db')
    this.sqlite = new DatabaseSync(this.file)
    this.migrate()
  }

  private migrate(): void {
    this.sqlite.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_run (
        id TEXT PRIMARY KEY,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        status TEXT NOT NULL,
        modules TEXT NOT NULL,
        error TEXT
      );

      CREATE TABLE IF NOT EXISTS raw_payload (
        id TEXT PRIMARY KEY,
        sync_run_id TEXT,
        module TEXT NOT NULL,
        url TEXT,
        collected_at TEXT NOT NULL,
        body TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        schema_hash TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_raw_module ON raw_payload(module, collected_at);

      CREATE TABLE IF NOT EXISTS mutation (
        id TEXT PRIMARY KEY,
        at TEXT NOT NULL,
        op TEXT NOT NULL,
        module TEXT NOT NULL,
        label TEXT NOT NULL,
        target TEXT,
        summary TEXT NOT NULL,
        data_source TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        reversible INTEGER NOT NULL DEFAULT 0,
        patches_before TEXT,
        patches_after TEXT,
        undo_of TEXT,
        error TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_mutation_at ON mutation(at);
      CREATE INDEX IF NOT EXISTS idx_mutation_status ON mutation(status, data_source);
    `)
  }

  /* ---------------- 写操作审计（mutation） ---------------- */

  insertMutation(row: MutationRowInput): void {
    this.sqlite
      .prepare(
        `INSERT INTO mutation
           (id, at, op, module, label, target, summary, data_source, kind, status, reversible, patches_before, patches_after, undo_of, error)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.at,
        row.op,
        row.module,
        row.label,
        row.target ?? null,
        row.summary,
        row.dataSource,
        row.kind,
        row.status,
        row.reversible ? 1 : 0,
        row.patchesBefore ?? null,
        row.patchesAfter ?? null,
        row.undoOf ?? null,
        row.error ?? null,
      )
  }

  /** 最近的操作记录（默认按时间倒序），`at` 相同再按写入顺序倒序 */
  listMutations(query: { limit?: number; module?: string; status?: string } = {}): MutationRow[] {
    const where: string[] = []
    const params: Array<string | number> = []
    if (query.module) {
      where.push('module = ?')
      params.push(query.module)
    }
    if (query.status) {
      where.push('status = ?')
      params.push(query.status)
    }
    const limit = Math.min(Math.max(query.limit ?? 100, 1), 500)
    const sql = `SELECT * FROM mutation ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY at DESC, rowid DESC LIMIT ?`
    const rows = this.sqlite.prepare(sql).all(...params, limit) as unknown as MutationDbRow[]
    return rows.map(toMutationRow)
  }

  getMutation(id: string): MutationRow | null {
    const row = this.sqlite.prepare('SELECT * FROM mutation WHERE id = ?').get(id) as MutationDbRow | undefined
    return row ? toMutationRow(row) : null
  }

  setMutationStatus(id: string, status: string): void {
    this.sqlite.prepare('UPDATE mutation SET status = ? WHERE id = ?').run(status, id)
  }

  /** 仍处于 applied 的记录，按 at,rowid 升序（mock 同步重放与撤销冲突判定都用它） */
  listAppliedMutations(dataSource: string): MutationRow[] {
    const rows = this.sqlite
      .prepare("SELECT * FROM mutation WHERE data_source = ? AND status = 'applied' ORDER BY at ASC, rowid ASC")
      .all(dataSource) as unknown as MutationDbRow[]
    return rows.map(toMutationRow)
  }

  clearMutations(): void {
    this.sqlite.exec('DELETE FROM mutation')
  }

  countMutations(status?: string): number {
    const row = status
      ? (this.sqlite.prepare('SELECT COUNT(*) AS n FROM mutation WHERE status = ?').get(status) as { n: number })
      : (this.sqlite.prepare('SELECT COUNT(*) AS n FROM mutation').get() as { n: number })
    return row.n
  }

  getRaw<T>(key: string): { value: T; updatedAt: string } | null {
    const row = this.sqlite.prepare('SELECT value, updated_at FROM kv WHERE key = ?').get(key) as
      | { value: string; updated_at: string }
      | undefined
    if (!row) return null
    return { value: JSON.parse(row.value) as T, updatedAt: row.updated_at }
  }

  setRaw<T>(key: string, value: T, updatedAt = new Date().toISOString()): string {
    this.sqlite
      .prepare(
        `INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), updatedAt)
    return updatedAt
  }

  deletePrefix(prefix: string): void {
    this.sqlite.prepare('DELETE FROM kv WHERE key LIKE ?').run(`${prefix}%`)
  }

  listKeys(prefix: string): Array<{ key: string; updatedAt: string }> {
    const rows = this.sqlite
      .prepare('SELECT key, updated_at FROM kv WHERE key LIKE ? ORDER BY key')
      .all(`${prefix}%`) as Array<{ key: string; updated_at: string }>
    return rows.map((row) => ({ key: row.key, updatedAt: row.updated_at }))
  }

  insertSyncRun(run: {
    id: string
    startedAt: string
    status: string
    modules: string
    finishedAt?: string
    error?: string
  }): void {
    this.sqlite
      .prepare(
        'INSERT INTO sync_run (id, started_at, finished_at, status, modules, error) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(run.id, run.startedAt, run.finishedAt ?? null, run.status, run.modules, run.error ?? null)
  }

  updateSyncRun(id: string, patch: { status: string; finishedAt?: string; modules?: string; error?: string }): void {
    this.sqlite
      .prepare('UPDATE sync_run SET status = ?, finished_at = ?, modules = ?, error = ? WHERE id = ?')
      .run(patch.status, patch.finishedAt ?? null, patch.modules ?? '[]', patch.error ?? null, id)
  }

  getSyncRun(id: string):
    | { id: string; startedAt: string; finishedAt?: string; status: string; modules: string; error?: string }
    | null {
    const row = this.sqlite.prepare('SELECT * FROM sync_run WHERE id = ?').get(id) as
      | { id: string; started_at: string; finished_at: string | null; status: string; modules: string; error: string | null }
      | undefined
    if (!row) return null
    return {
      id: row.id,
      startedAt: row.started_at,
      finishedAt: row.finished_at ?? undefined,
      status: row.status,
      modules: row.modules,
      error: row.error ?? undefined,
    }
  }

  insertRawPayload(payload: {
    id: string
    syncRunId: string
    module: string
    url?: string
    collectedAt: string
    body: string
    sha256: string
    schemaHash: string
  }): void {
    this.sqlite
      .prepare(
        'INSERT INTO raw_payload (id, sync_run_id, module, url, collected_at, body, sha256, schema_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        payload.id,
        payload.syncRunId,
        payload.module,
        payload.url ?? null,
        payload.collectedAt,
        payload.body,
        payload.sha256,
        payload.schemaHash,
      )
  }

  countRawPayload(module?: string): number {
    const row = module
      ? (this.sqlite.prepare('SELECT COUNT(*) AS n FROM raw_payload WHERE module = ?').get(module) as { n: number })
      : (this.sqlite.prepare('SELECT COUNT(*) AS n FROM raw_payload').get() as { n: number })
    return row.n
  }

  /** 最近一次同步（含模块结果），用于 /api/meta 暴露采集健康度 */
  latestSyncRun(): {
    id: string
    startedAt: string
    finishedAt?: string
    status: string
    modules: string
    error?: string
  } | null {
    const row = this.sqlite
      .prepare('SELECT * FROM sync_run ORDER BY started_at DESC LIMIT 1')
      .get() as
      | { id: string; started_at: string; finished_at: string | null; status: string; modules: string; error: string | null }
      | undefined
    if (!row) return null
    return {
      id: row.id,
      startedAt: row.started_at,
      finishedAt: row.finished_at ?? undefined,
      status: row.status,
      modules: row.modules,
      error: row.error ?? undefined,
    }
  }

  /** 最近一次成功落库的接口结构指纹，用于检测「接口改版」 */
  latestSchemaHash(module: string): string | null {
    const row = this.sqlite
      .prepare('SELECT schema_hash FROM raw_payload WHERE module = ? ORDER BY collected_at DESC LIMIT 1')
      .get(module) as { schema_hash: string } | undefined
    return row?.schema_hash ?? null
  }

  /** 按「模块 + 接口 URL」取最近一次结构指纹（同一模块会调多个接口，不能混着比） */
  latestSchemaHashForUrl(module: string, url: string): string | null {
    const row = this.sqlite
      .prepare(
        'SELECT schema_hash FROM raw_payload WHERE module = ? AND url = ? ORDER BY collected_at DESC LIMIT 1',
      )
      .get(module, url) as { schema_hash: string } | undefined
    return row?.schema_hash ?? null
  }

  close(): void {
    this.sqlite.close()
  }
}

/* ---------------- mutation 行类型 ---------------- */

interface MutationDbRow {
  id: string
  at: string
  op: string
  module: string
  label: string
  target: string | null
  summary: string
  data_source: string
  kind: string
  status: string
  reversible: number
  patches_before: string | null
  patches_after: string | null
  undo_of: string | null
  error: string | null
}

export interface MutationRow {
  id: string
  at: string
  op: string
  module: string
  label: string
  target?: string
  summary: string
  dataSource: string
  kind: string
  status: string
  reversible: boolean
  patchesBefore?: string
  patchesAfter?: string
  undoOf?: string
  error?: string
}

export interface MutationRowInput extends MutationRow {}

function toMutationRow(row: MutationDbRow): MutationRow {
  return {
    id: row.id,
    at: row.at,
    op: row.op,
    module: row.module,
    label: row.label,
    target: row.target ?? undefined,
    summary: row.summary,
    dataSource: row.data_source,
    kind: row.kind,
    status: row.status,
    reversible: row.reversible === 1,
    patchesBefore: row.patches_before ?? undefined,
    patchesAfter: row.patches_after ?? undefined,
    undoOf: row.undo_of ?? undefined,
    error: row.error ?? undefined,
  }
}
