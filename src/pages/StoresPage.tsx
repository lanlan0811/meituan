import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { DataStamp, PageError, PageSkeleton } from '../components/AsyncState'
import { Switch } from '../components/Switch'
import { useSettings, useStores, useWriteCapabilities } from '../data/hooks'
import { api, runSyncFlow } from '../data/api'
import { ApiError, describeError } from '../data/client'
import { useWriteAction } from '../data/writes'
import type { StoreSettings } from '../data/types'
import { useScopedStore } from '../store/StoreScopeStore'
import { useToast } from '../store/ToastStore'

const yuan = (value: number) => `¥${Math.round(value).toLocaleString('zh-CN')}`

function sameSettings(a: StoreSettings, b: StoreSettings): boolean {
  return (
    a.businessHours === b.businessHours &&
    a.cutOffMinutes === b.cutOffMinutes &&
    a.alertBadReview === b.alertBadReview &&
    a.followBasePrice === b.followBasePrice
  )
}

export function StoresPage() {
  const { showToast } = useToast()
  const scope = useScopedStore()
  const storesQuery = useStores()
  const settingsQuery = useSettings()
  const capabilitiesQuery = useWriteCapabilities()
  const queryClient = useQueryClient()
  const write = useWriteAction()

  const [syncing, setSyncing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState<StoreSettings | null>(null)
  const [busyStoreId, setBusyStoreId] = useState<string | null>(null)

  const stored = settingsQuery.data?.stores
  useEffect(() => {
    if (stored) setForm((previous) => previous ?? stored)
  }, [stored])

  if (storesQuery.isLoading || scope.loading || settingsQuery.isLoading) {
    return <PageSkeleton rows={5} />
  }
  if (storesQuery.isError || !storesQuery.data || !stored) {
    return <PageError error={storesQuery.error} onRetry={() => void storesQuery.refetch()} />
  }

  const data = storesQuery.data
  const allStores = data.items
  const stores = scope.store ? allStores.filter((store) => store.id === scope.store?.id) : allStores
  const dirty = form ? !sameSettings(form, stored) : false

  const acceptingCapability = capabilitiesQuery.data?.items.find((item) => item.id === 'store.accepting')
  const acceptingDisabled = Boolean(capabilitiesQuery.data && !acceptingCapability?.enabled)

  const syncAll = async () => {
    if (syncing) return
    setSyncing(true)
    try {
      const run = await runSyncFlow()
      const failure = run.modules.find((item) => item.error)?.error
      showToast(run.status === 'failed' ? failure ?? '同步失败' : `${allStores.length} 家门店已同步`)
      await storesQuery.refetch()
    } catch (error) {
      showToast(error instanceof ApiError ? error.message : '同步失败')
    } finally {
      setSyncing(false)
    }
  }

  const saveSettings = async () => {
    if (!form || saving || !dirty) return
    setSaving(true)
    try {
      const response = await api.putSettingsStores(form)
      setForm(response.stores)
      await queryClient.invalidateQueries({ queryKey: ['settings'] })
      showToast('营业设置已保存到本机（不提交到美团）')
    } catch (error) {
      showToast(describeError(error, '保存失败'))
    } finally {
      setSaving(false)
    }
  }

  const toggleAccepting = async (store: (typeof allStores)[number]) => {
    if (busyStoreId) return
    setBusyStoreId(store.id)
    try {
      await write('store.accepting', { storeId: store.id, accepting: !store.accepting })
    } finally {
      setBusyStoreId(null)
    }
  }

  return (
    <>
      <div className="ms-top">
        <div>
          <h1 className="ms-title">门店管理</h1>
          <p className="ms-sub">
            {scope.store
              ? `${scope.store.name} · 已筛选（共 ${allStores.length} 家门店）`
              : `${allStores.length} 家门店 · 数据来自美团经营宝`}
          </p>
        </div>
        <div className="ms-top__actions">
          {scope.store ? (
            <button type="button" className="ts-btn ts-btn--secondary" onClick={() => scope.setSelectedId(null)}>
              查看全部门店
            </button>
          ) : null}
          <button type="button" className="ts-btn ts-btn--secondary" onClick={() => void syncAll()} disabled={syncing}>
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 11a8 8 0 1 0-2.3 5.7" />
              <path d="M20 4v7h-7" />
            </svg>
            <span>{syncing ? '同步中…' : '同步全部'}</span>
          </button>
        </div>
      </div>

      <div className="ms-body">
        <div className="ms-split ms-split--stores">
          <section className="ms-card">
            <div className="ms-card__head">
              <div>
                <h2 className="ms-card__title">门店列表</h2>
                <p className="ms-card__meta">
                  共 {stores.length} 家门店
                  {scope.store ? ` · 全部 ${allStores.length} 家` : ''}
                  <DataStamp updatedAt={data.updatedAt} />
                </p>
              </div>
              <span className="ts-badge ts-badge--success">{stores.length} 家</span>
            </div>
            <div className="ms-card__body ms-scroll" style={{ paddingLeft: '0', paddingRight: '0', paddingBottom: '0' }}>
              <div className="ms-stores">
                {stores.map((store, index) => (
                  <div className="ms-row" key={store.id}>
                    <span className="ms-row__no">{String(index + 1).padStart(2, '0')}</span>
                    <div className="ms-row__main">
                      <span className="ms-row__name">
                        {store.name}
                        <span className={store.accepting ? 'ts-badge ts-badge--success' : 'ts-badge ts-badge--warning'}>
                          {store.accepting ? '接单中' : '已暂停接单'}
                        </span>
                      </span>
                      <span className="ms-row__meta">
                        <span>{store.district || '—'}</span>
                        <span>店号 {store.storeNo}</span>
                      </span>
                    </div>
                    <div className="ms-row__metric">
                      <span className="ms-num">{store.exposure.toLocaleString('zh-CN')}</span>
                      <span className="ms-lbl">曝光人数</span>
                    </div>
                    <div className="ms-row__metric">
                      <span className="ms-num">{yuan(store.revenue)}</span>
                      <span className="ms-lbl">近 7 天核销</span>
                    </div>
                    <div className="ms-row__metric">
                      <span className="ms-num">{store.rating.toFixed(2)}</span>
                      <span className="ms-lbl">评分</span>
                    </div>
                    <Link
                      className="ms-icon-link"
                      to="/reviews"
                      aria-label={`查看${store.name}评价`}
                      onClick={() => scope.setSelectedId(store.id)}
                    >
                      <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z" />
                      </svg>
                    </Link>
                    <Link
                      className="ms-icon-link"
                      to="/products"
                      aria-label={`查看${store.name}商品价格`}
                      onClick={() => scope.setSelectedId(store.id)}
                    >
                      <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M3 7l9-4 9 4v10l-9 4-9-4z" />
                        <path d="M3 7l9 4 9-4M12 11v10" />
                      </svg>
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <div className="ms-col">
            <section className="ms-card">
              <div className="ms-card__head">
                <div>
                  <h2 className="ms-card__title">营业设置</h2>
                  <p className="ms-card__meta">本机配置 · 保存后立即生效，不会提交到美团</p>
                </div>
                {dirty ? <span className="ts-badge ts-badge--warning">未保存</span> : null}
              </div>
              <div className="ms-card__body">
                {form ? (
                  <div className="ms-form">
                    <label className="ts-field" htmlFor="business-hours">
                      <span className="ts-field__label">统一营业时间</span>
                      <input
                        id="business-hours"
                        className="ts-input"
                        value={form.businessHours}
                        onChange={(event) => setForm({ ...form, businessHours: event.target.value })}
                        placeholder="09:00 – 20:00"
                      />
                    </label>
                    <label className="ts-field" htmlFor="cut-off">
                      <span className="ts-field__label">打烊前停止接单（分钟）</span>
                      <input
                        id="cut-off"
                        className="ts-input"
                        type="number"
                        min={0}
                        max={240}
                        value={form.cutOffMinutes}
                        onChange={(event) =>
                          setForm({ ...form, cutOffMinutes: Number(event.target.value) || 0 })
                        }
                      />
                      <span className="ts-field__hint">0–240 分钟；0 表示打烊前仍可接单</span>
                    </label>
                    <div className="ms-setting">
                      <div className="ms-setting__main">
                        <span className="ms-setting__name">差评提醒</span>
                        <span className="ms-setting__hint">评价页出现待回复的 1–2 星评价时，顶部给提示条</span>
                      </div>
                      <Switch
                        checked={form.alertBadReview}
                        onChange={(checked) => setForm({ ...form, alertBadReview: checked })}
                        label="差评提醒"
                      />
                    </div>
                    <div className="ms-setting">
                      <div className="ms-setting__main">
                        <span className="ms-setting__name">跟随基准价</span>
                        <span className="ms-setting__hint">价格矩阵对齐时按南山旗舰店的基准价执行</span>
                      </div>
                      <Switch
                        checked={form.followBasePrice}
                        onChange={(checked) => setForm({ ...form, followBasePrice: checked })}
                        label="跟随基准价"
                      />
                    </div>
                    <div className="ms-form__actions">
                      <button
                        type="button"
                        className="ts-btn ts-btn--primary ts-btn--sm"
                        onClick={() => void saveSettings()}
                        disabled={!dirty || saving}
                      >
                        {saving ? '保存中…' : '保存设置'}
                      </button>
                      {dirty ? (
                        <button
                          type="button"
                          className="ts-btn ts-btn--ghost ts-btn--sm"
                          onClick={() => setForm(stored)}
                        >
                          放弃修改
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            </section>

            <section className="ms-card">
              <div className="ms-card__head">
                <div>
                  <h2 className="ms-card__title">接单开关</h2>
                  <p className="ms-card__meta">
                    {scope.store ? `当前门店：${scope.store.name}` : '按当前筛选列出全部门店'}
                  </p>
                </div>
                {acceptingDisabled ? (
                  <span className="ts-badge ts-badge--warning">真实通道未录制</span>
                ) : (
                  <span className="ts-badge">实时生效</span>
                )}
              </div>
              <div className="ms-card__body">
                {acceptingDisabled ? (
                  <p className="ms-hint ms-hint--inline">{acceptingCapability?.disabledReason}</p>
                ) : null}
                <div className="ms-warn-list">
                  {stores.map((store) => (
                    <div className="ms-warn-item" key={`accept-${store.id}`}>
                      <div className="ms-warn-item__main">
                        <span className="ms-warn-item__name">{store.name}</span>
                        <span className="ms-warn-item__meta">
                          {store.accepting ? '正在接单，团购券可核销' : '已暂停接单，团购页显示休息中'}
                        </span>
                      </div>
                      <Switch
                        checked={store.accepting}
                        onChange={() => void toggleAccepting(store)}
                        label={`${store.name}接单开关`}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <section className="ms-card">
              <div className="ms-card__head">
                <div>
                  <h2 className="ms-card__title">同步记录</h2>
                  <p className="ms-card__meta">最近一次同步</p>
                </div>
              </div>
              <div className="ms-card__body">
                <div className="ms-log">
                  {data.syncLog.length ? (
                    data.syncLog.map((entry) => (
                      <div className="ms-log__item" key={`${entry.at}-${entry.text}`}>
                        <span className="ms-log__time">{entry.at}</span>
                        <span className={entry.ok ? 'ms-log__text' : 'ms-log__text ms-warn'}>{entry.text}</span>
                      </div>
                    ))
                  ) : (
                    <p className="ms-empty">还没有同步记录</p>
                  )}
                </div>
              </div>
            </section>
          </div>
        </div>

        <p className="ms-foot">
          <span>门店、评分、评价、商品均来自经营宝接口；营业设置保存在本机，接单开关按数据源提交。</span>
          <span>数据来自美团经营宝</span>
        </p>
      </div>
    </>
  )
}
