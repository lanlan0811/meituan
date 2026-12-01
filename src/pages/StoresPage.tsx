import { useState } from 'react'
import { Link } from 'react-router-dom'
import { DataStamp, PageError, PageSkeleton } from '../components/AsyncState'
import { useStores } from '../data/hooks'
import { runSyncFlow } from '../data/api'
import { ApiError } from '../data/client'
import { useToast } from '../store/ToastStore'

const yuan = (value: number) => `¥${Math.round(value).toLocaleString('zh-CN')}`

export function StoresPage() {  const { showToast } = useToast()
  const storesQuery = useStores()
  const data = storesQuery.data
  const [syncing, setSyncing] = useState(false)

  if (storesQuery.isLoading) return <PageSkeleton rows={5} />
  if (storesQuery.isError || !data) {
    return <PageError error={storesQuery.error} onRetry={() => void storesQuery.refetch()} />
  }

  const stores = data.items

  const syncAll = async () => {
    if (syncing) return
    setSyncing(true)
    try {
      const run = await runSyncFlow()
      const failure = run.modules.find((item) => item.error)?.error
      showToast(run.status === 'failed' ? failure ?? '同步失败' : `${stores.length} 家门店已同步`)
      await storesQuery.refetch()
    } catch (error) {
      showToast(error instanceof ApiError ? error.message : '同步失败')
    } finally {
      setSyncing(false)
    }
  }

  return (
    <>
      <div className="ms-top">
        <div>
          <h1 className="ms-title">门店管理</h1>
          <p className="ms-sub">{stores.length} 家门店 · 数据来自美团经营宝</p>
        </div>
        <div className="ms-top__actions">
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
                      <span className="ms-row__name">{store.name}</span>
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
                    <Link className="ms-icon-link" to="/reviews" aria-label={`查看${store.name}评价`}>
                      <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z" />
                      </svg>
                    </Link>
                    <Link className="ms-icon-link" to="/products" aria-label={`查看${store.name}商品价格`}>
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

          <div className="ms-split" style={{ gridTemplateColumns: 'minmax(0,1fr)', gap: 'var(--ts-space-4)' }}>
            <section className="ms-card">
              <div className="ms-card__head">
                <div>
                  <h2 className="ms-card__title">数据说明</h2>
                  <p className="ms-card__meta">只读 · 数据来自经营宝</p>
                </div>
              </div>
              <div className="ms-card__body">
                <div className="ms-setting">
                  <div className="ms-setting__main">
                    <span className="ms-setting__name">门店清单</span>
                    <span className="ms-setting__hint">来自经营宝「门店选择器」接口（shopinfo）</span>
                  </div>
                  <span className="ms-setting__value ms-num">{stores.length} 家</span>
                </div>
                <div className="ms-setting">
                  <div className="ms-setting__main">
                    <span className="ms-setting__name">门店评分</span>
                    <span className="ms-setting__hint">来自评价数据接口（review/shop/dataList）</span>
                  </div>
                  <span className="ms-setting__value ms-num">实时</span>
                </div>
                <div className="ms-setting">
                  <div className="ms-setting__main">
                    <span className="ms-setting__name">交易指标</span>
                    <span className="ms-setting__hint">该账号在经营宝没有交易分析权限，暂不展示</span>
                  </div>
                  <span className="ms-setting__value">未接入</span>
                </div>
                <div className="ms-setting">
                  <div className="ms-setting__main">
                    <span className="ms-setting__name">同步方式</span>
                    <span className="ms-setting__hint">复用本机已登录的经营宝会话，直接调官方接口</span>
                  </div>
                  <span className="ms-setting__value">API</span>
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
          <span>门店、评分、评价、商品均来自经营宝接口；页面只读，不回写美团。</span>
          <span>数据来自美团经营宝</span>
        </p>
      </div>
    </>
  )
}
