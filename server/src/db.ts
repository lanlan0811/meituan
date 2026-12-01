import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import type { DatabaseSync as SqliteDatabase } from 'node:sqlite'

// 用 require 拿内置 sqlite：Vite/Vitest 会把静态 `import 'node:sqlite'` 当成外部依赖解析失败
const require = createRequire(import.meta.url)
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite')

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
    `)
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
