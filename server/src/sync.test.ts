import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Page } from 'playwright-core'
import { loadConfig } from './config'
import { Db } from './db'
import { Snapshots } from './snapshots'
import { SessionStore } from './auth/session'
import type { AuthProvider } from './auth/provider'
import { SyncService } from './sync'
import { sha256, schemaHash } from './collectors/schema'
import type { Collector, CollectorOutput } from './collectors/types'
import type { StoreRow } from '../../shared/domain'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.()
})

const STORE_ROWS: StoreRow[] = [
  {
    id: 'nanshan',
    name: '南山旗舰店',
    district: '南山 · 海岸城',
    storeNo: '88421093',
    rating: 4.81,
    revenue: 68420,
    exposure: 58420,
    ctr: 6.8,
    visits: 192,
    mom: 9.4,
    authExpiresAt: '12/19',
    authExpiringSoon: false,
    accepting: true,
  },
]

function makeService(collector: Collector) {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'dental-sync-'))
  const db = new Db(dataDir)
  const snapshots = new Snapshots(db)
  const session = new SessionStore(db)
  session.login({ name: '测试账号', storeCount: 1 })
  const config = loadConfig({ dataDir, dataSource: 'merchant-web' })
  const provider = {
    kind: 'merchant-web',
    page: async () => ({}) as unknown as Page,
  } as unknown as AuthProvider
  const service = new SyncService({
    config,
    db,
    snapshots,
    session,
    provider,
    collectors: (module) => (module === 'stores' ? collector : undefined),
  })
  cleanups.push(() => {
    db.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  return { service, db, snapshots }
}

function output(body: unknown, warnings: string[] = []): CollectorOutput {
  const text = JSON.stringify(body)
  return {
    snapshots: [{ key: 'stores', value: STORE_ROWS }],
    raw: [
      {
        module: 'stores',
        url: 'https://e.dianping.com/api/store/list',
        method: 'GET',
        status: 200,
        body: text,
        sha256: sha256(text),
        schemaHash: schemaHash(body),
        collectedAt: new Date().toISOString(),
      },
    ],
    warnings,
  }
}

describe('真实通道同步编排', () => {
  it('采集成功：写快照 + raw_payload，模块状态 done', async () => {
    const { service, db, snapshots } = makeService({
      module: 'stores',
      pagePath: '/store',
      description: '门店',
      implemented: true,
      collect: async () => output({ code: 0, data: [{ id: 1, name: '南山旗舰店' }] }),
    })

    const run = await service.run(['stores'])
    expect(run.status).toBe('done')
    expect(run.modules[0]).toMatchObject({ module: 'stores', status: 'done', rawCount: 1 })
    expect(snapshots.get('stores')?.value).toEqual(STORE_ROWS)
    expect(db.countRawPayload('stores')).toBe(1)
  })

  it('接口结构变化：模块仍然成功，但带「可能改版」警告', async () => {
    let version = 0
    const { service } = makeService({
      module: 'stores',
      pagePath: '/store',
      description: '门店',
      implemented: true,
      collect: async () =>
        output(
          version === 0
            ? { code: 0, data: { id: 1 } }
            : { code: 0, data: { id: 1, title: '新字段' } },
        ),
    })

    const first = await service.run(['stores'])
    expect(first.status).toBe('done')
    expect(first.modules[0]?.warnings ?? []).toEqual([])

    version = 1
    const second = await service.run(['stores'])
    expect(second.status).toBe('done')
    expect(second.modules[0]?.warnings?.join(' ')).toContain('改版')
  })

  it('第一次失败会自动重试，成功后标记重试次数', async () => {
    let calls = 0
    const { service } = makeService({
      module: 'stores',
      pagePath: '/store',
      description: '门店',
      implemented: true,
      collect: async () => {
        calls += 1
        if (calls === 1) throw new Error('网络抖动')
        return output({ code: 0, data: [{ id: 1 }] })
      },
    })

    const run = await service.run(['stores'])
    expect(calls).toBe(2)
    expect(run.status).toBe('done')
    expect(run.modules[0]?.warnings?.join(' ')).toContain('重试')
  })

  it('采集器未实现：模块 skipped，整次同步仍然判成功', async () => {
    const { service } = makeService({
      module: 'stores',
      pagePath: '/store',
      description: '门店',
      implemented: false,
      collect: async () => {
        throw new Error('should not be called')
      },
    })
    const run = await service.run(['stores'])
    // 未接入 != 失败：否则界面会一直报「最近一次同步失败」，把成功的数据也否定掉
    expect(run.status).toBe('done')
    expect(run.modules[0]?.status).toBe('skipped')
    expect(run.modules[0]?.warnings?.join(' ')).toContain('尚未接入')
  })
})
