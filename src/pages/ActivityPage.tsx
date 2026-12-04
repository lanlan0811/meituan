import { useState } from 'react'
import { DataStamp, PageError, PageSkeleton } from '../components/AsyncState'
import { SourceBadge } from '../components/SourceBadge'
import { Tabs } from '../components/Tabs'
import { useMutations, useWriteCapabilities } from '../data/hooks'
import { useUndoAction } from '../data/writes'
import type { MutationRecord } from '../data/types'
import { useToast } from '../store/ToastStore'

type FilterKey = 'all' | 'undoable' | 'undone' | 'failed'

const STATUS_LABEL: Record<MutationRecord['status'], string> = {
  applied: '已生效',
  undone: '已撤销',
  failed: '失败',
}

const MODULE_LABEL: Record<string, string> = {
  reviews: '评价',
  stores: '门店',
  products: '商品',
  prices: '价格',
}

const timeLabel = (iso: string) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(
    date.getHours(),
  ).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function ActivityPage() {
  const { showToast } = useToast()
  const undo = useUndoAction()
  const [filter, setFilter] = useState<FilterKey>('all')
  const [busyId, setBusyId] = useState<string | null>(null)

  const mutationsQuery = useMutations(100)
  const capabilitiesQuery = useWriteCapabilities()

  if (mutationsQuery.isLoading) return <PageSkeleton rows={5} />
  if (mutationsQuery.isError || !mutationsQuery.data) {
    return <PageError error={mutationsQuery.error} onRetry={() => void mutationsQuery.refetch()} />
  }

  const dataSource = capabilitiesQuery.data?.dataSource ?? 'mock'
  const recorded = capabilitiesQuery.data?.recordedUpstream ?? 0
  const total = capabilitiesQuery.data?.totalUpstream ?? 0
  const all = mutationsQuery.data.items
  const latestUndoable = all.find((item) => item.undoable)

  const items = all.filter((item) => {
    if (filter === 'undoable') return item.undoable
    if (filter === 'undone') return item.status === 'undone'
    if (filter === 'failed') return item.status === 'failed'
    return true
  })

  const runUndo = async (record: MutationRecord) => {
    if (busyId) return
    setBusyId(record.id)
    const result = await undo(record.id)
    setBusyId(null)
    if (!result) showToast(record.undoBlockedReason ?? '撤销失败，请刷新后重试')
  }

  return (
    <>
      <div className="ms-top">
        <div>
          <h1 className="ms-title">操作记录</h1>
          <p className="ms-sub">
            共 {all.length} 条业务修改 · 可撤销 {mutationsQuery.data.undoableCount} 条
            <DataStamp updatedAt={all[0]?.at} />
          </p>
        </div>
        <div className="ms-top__actions">
          <SourceBadge dataSource={dataSource} />
          <button
            type="button"
            className="ts-btn ts-btn--primary"
            onClick={() => (latestUndoable ? void runUndo(latestUndoable) : undefined)}
            disabled={!latestUndoable || busyId !== null}
            title={latestUndoable ? `撤销：${latestUndoable.summary}` : '没有可撤销的操作'}
          >
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 14L4 9l5-5" />
              <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
            </svg>
            <span>撤销最近一次</span>
          </button>
        </div>
      </div>

      <div className="ms-body">
        {dataSource === 'merchant-web' ? (
          <div className={recorded > 0 ? 'ms-notice' : 'ms-notice ms-notice--danger'}>
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v6M12 16.5v.5" />
            </svg>
            <div className="ms-notice__text">
              <span className="ms-notice__title">
                真实通道录制进度：{recorded}/{total}
              </span>
              <span className="ms-notice__hint">
                {recorded === 0
                  ? '还没有录制任何写接口，写操作全部禁用。运行 pnpm probe:write 录一次真实操作，再把 path/body 填进 write-endpoints.json。'
                  : `已录制 ${recorded} 个写接口；真实提交不可撤销，也不会自动重试。`}
              </span>
            </div>
          </div>
        ) : null}

        <section className="ms-card">
          <div className="ms-card__head">
            <div>
              <h2 className="ms-card__title">操作审计</h2>
              <p className="ms-card__meta">
                只记录会改到美团业务数据的操作；营业设置、模板、草稿属于本机配置，不进审计
              </p>
            </div>
          </div>
          <div className="ms-card__body" style={{ paddingTop: 0 }}>
            <Tabs<FilterKey>
              value={filter}
              onChange={setFilter}
              ariaLabel="操作记录筛选"
              tabs={[
                { value: 'all', label: `全部 ${all.length}` },
                { value: 'undoable', label: `可撤销 ${all.filter((item) => item.undoable).length}` },
                { value: 'undone', label: `已撤销 ${all.filter((item) => item.status === 'undone').length}` },
                { value: 'failed', label: `失败 ${all.filter((item) => item.status === 'failed').length}` },
              ]}
            />

            {items.length === 0 ? (
              <p className="ms-empty">
                {all.length === 0
                  ? '还没有业务写操作。回复评价、改价、接单开关都会记在这里；本地设置不进入审计。'
                  : '这个筛选下没有记录'}
              </p>
            ) : (
              <div className="ms-activity">
                {items.map((record) => (
                  <div className="ms-activity__row" key={record.id}>
                    <time className="ms-activity__time">{timeLabel(record.at)}</time>
                    <div className="ms-activity__main">
                      <span className="ms-activity__summary">
                        {record.summary}
                        {record.undoOf ? <span className="ms-activity__undo-tag">撤销记录</span> : null}
                      </span>
                      <span className="ms-activity__meta">
                        <span className="ts-badge">{MODULE_LABEL[record.module] ?? record.module}</span>
                        <span className="ts-badge">{record.label}</span>
                        <SourceBadge dataSource={record.dataSource} />
                        {record.undoBlockedReason ? (
                          <span className="ms-activity__blocked">{record.undoBlockedReason}</span>
                        ) : null}
                        {record.error ? <span className="ms-warn">{record.error}</span> : null}
                      </span>
                    </div>
                    <span
                      className={
                        record.status === 'failed'
                          ? 'ts-badge ts-badge--danger'
                          : record.status === 'undone'
                            ? 'ts-badge'
                            : 'ts-badge ts-badge--success'
                      }
                    >
                      {STATUS_LABEL[record.status]}
                    </span>
                    {record.undoable ? (
                      <button
                        type="button"
                        className="ts-btn ts-btn--sm ts-btn--secondary"
                        onClick={() => void runUndo(record)}
                        disabled={busyId !== null}
                      >
                        {busyId === record.id ? '撤销中…' : '撤销'}
                      </button>
                    ) : record.undoOf ? (
                      <span className="ms-activity__locked">—</span>
                    ) : record.status === 'applied' && record.reversible ? (
                      <span className="ms-activity__locked" title={record.undoBlockedReason}>
                        需先撤销后面的
                      </span>
                    ) : record.reversible ? (
                      <span className="ms-activity__locked">—</span>
                    ) : (
                      <span className="ms-activity__locked" title="真实通道提交后不可回滚">
                        <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="4" y="10" width="16" height="10" rx="2" />
                          <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                        </svg>
                        不可撤销
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <p className="ms-foot">
          <span>撤销只回滚本机快照；同一条数据后面还有修改时，需要先撤销后面的操作。</span>
          <span>{dataSource === 'mock' ? '模拟数据 · 可撤销' : '真实数据 · 不可撤销'}</span>
        </p>
      </div>
    </>
  )
}
