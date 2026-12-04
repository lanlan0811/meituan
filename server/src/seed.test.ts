import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { RATING_DIST, RATING_SUMMARY, STORES } from '../../shared/seed'
import { Db } from './db'
import { seedMockSnapshots } from './seed'
import { Snapshots } from './snapshots'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.()
})

function makeSnapshots() {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'dental-seed-'))
  const db = new Db(dataDir)
  const snapshots = new Snapshots(db)
  seedMockSnapshots(snapshots, new Date('2026-11-30T10:00:00+08:00'))
  cleanups.push(() => {
    db.close()
    rmSync(dataDir, { recursive: true, force: true })
  })
  return snapshots
}

describe('mock 种子：按门店口径可加总', () => {
  it('评价分布/总数/差评/已回复各店相加等于账户值', () => {
    const snapshots = makeSnapshots()
    const meta = snapshots.get('reviews:meta')?.value
    expect(meta?.byStore).toBeTruthy()
    const byStore = Object.values(meta?.byStore ?? {})
    expect(byStore).toHaveLength(STORES.length)

    for (const index of [0, 1, 2, 3, 4]) {
      const sum = byStore.reduce((total, item) => total + (item.dist[index]?.count ?? 0), 0)
      expect(sum).toBe(RATING_DIST[index]?.count)
    }
    expect(byStore.reduce((sum, item) => sum + item.summary.total, 0)).toBe(
      RATING_DIST.reduce((sum, item) => sum + item.count, 0),
    )
    expect(byStore.reduce((sum, item) => sum + item.summary.bad, 0)).toBe(RATING_SUMMARY.bad)
    expect(byStore.reduce((sum, item) => sum + item.summary.replied, 0)).toBe(
      RATING_SUMMARY.replied,
    )
  })

  it('每店趋势逐日相加等于账户趋势', () => {
    const snapshots = makeSnapshots()
    const trend = snapshots.get('trend:14')?.value
    expect(trend?.byStore).toBeTruthy()
    for (const [index, point] of (trend?.points ?? []).entries()) {
      const sum = Object.values(trend?.byStore ?? {}).reduce(
        (total, series) => total + (series.points[index]?.value ?? 0),
        0,
      )
      expect(sum).toBe(point.value)
    }
    expect(Object.keys(trend?.byStore ?? {})).toEqual(STORES.map((store) => store.id))
  })

  it('门店行带券数，与「到店核销」账户口径一致（近 7 天）', () => {
    const snapshots = makeSnapshots()
    const stores = snapshots.get('overview:7d')?.value.stores ?? []
    expect(stores).toHaveLength(5)
    expect(stores.reduce((sum, store) => sum + (store.redeemedCount ?? 0), 0)).toBe(642)
    expect(stores.every((store) => typeof store.pendingCount === 'number')).toBe(true)
  })

  it('评价条目带 storeId，便于按店稳定筛选', () => {
    const snapshots = makeSnapshots()
    for (const key of ['reviews:pending', 'reviews:replied'] as const) {
      const items = snapshots.get(key)?.value ?? []
      expect(items.length).toBeGreaterThan(0)
      expect(items.every((item) => Boolean(item.storeId))).toBe(true)
    }
  })
})
