import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Switch } from '../components/Switch'
import { DataStamp, PageError, PageSkeleton } from '../components/AsyncState'
import { useStores } from '../data/hooks'
import { runSyncFlow } from '../data/api'
import { ApiError } from '../data/client'
import { useToast } from '../store/ToastStore'

const CALENDAR_ICON = (
  <>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </>
)

const yuan = (value: number) => `¥${value.toLocaleString('zh-CN')}`

export function StoresPage() {
  const { showToast } = useToast()
  const storesQuery = useStores()
  const data = storesQuery.data
  const [syncing, setSyncing] = useState(false)

  if (storesQuery.isLoading) return <PageSkeleton rows={5} />
  if (storesQuery.isError || !data) {
    return <PageError error={storesQuery.error} onRetry={() => void storesQuery.refetch()} />
  }

  const stores = data.items
  const settings = data.settings
  const expiringCount = stores.filter((store) => store.authExpiringSoon).length
  const diffs = data.priceDiffs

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

  const readOnly = (what: string) => showToast(`只读模式：${what}不会提交到美团`)

  return (
    <>
      <div className="ms-top">
        <div>
          <h1 className="ms-title">门店管理</h1>
          <p className="ms-sub">
            {stores.length} 家门店 · {expiringCount} 家授权 7 天内到期 · 数据来自美团经营宝
          </p>
        </div>
        <div className="ms-top__actions">
          <button type="button" className="ts-btn ts-btn--secondary" onClick={() => void syncAll()} disabled={syncing}>
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 11a8 8 0 1 0-2.3 5.7" />
              <path d="M20 4v7h-7" />
            </svg>
            <span>{syncing ? '同步中…' : '同步全部'}</span>
          </button>
          <button
            type="button"
            className="ts-btn ts-btn--primary"
            onClick={() => readOnly('新增门店')}
          >
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
            <span>添加门店</span>
          </button>
        </div>
      </div>

      <div className="ms-body">
        {expiringCount > 0 && (
          <div className="ms-notice">
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3l9 17H3z" />
              <path d="M12 10v4M12 17v.5" />
            </svg>
            <div className="ms-notice__text">
              <span className="ms-notice__title">{expiringCount} 家门店授权将在 7 天内到期</span>
              <span className="ms-notice__hint">
                到期后停止自动接单、核销与评价同步；续期需门店账号在美团商家后台确认。
              </span>
            </div>
            <div className="ms-notice__actions">
              <button
                type="button"
                className="ts-btn ts-btn--sm ts-btn--secondary"
                onClick={() =>
                  showToast(
                    `待续期：${stores
                      .filter((store) => store.authExpiringSoon)
                      .map((store) => store.name)
                      .join('、')}`,
                  )
                }
              >
                查看授权
              </button>
              <button type="button" className="ts-btn ts-btn--sm ts-btn--ghost" onClick={() => showToast('已静默 24 小时提醒')}>
                稍后提醒
              </button>
            </div>
          </div>
        )}

        <div className="ms-split ms-split--stores">
          <section className="ms-card">
            <div className="ms-card__head">
              <div>
                <h2 className="ms-card__title">门店列表</h2>
                <p className="ms-card__meta">
                  按近 7 天核销额排序
                  <DataStamp updatedAt={data.updatedAt} />
                </p>
              </div>
              <span className="ts-badge ts-badge--success">{stores.length} 家营业中</span>
            </div>
            <div className="ms-card__body ms-scroll" style={{ paddingLeft: '0', paddingRight: '0', paddingBottom: '0' }}>
              <div className="ms-stores">
                {stores.map((store, index) => (
                  <div className="ms-row" key={store.id}>
                    <span className="ms-row__no">{String(index + 1).padStart(2, '0')}</span>
                    <div className="ms-row__main">
                      <span className="ms-row__name">
                        {store.name} <span className="ts-badge ts-badge--success">营业中</span>
                      </span>
                      <span className="ms-row__meta">
                        <span>{store.district}</span>
                        <span>店号 {store.storeNo}</span>
                        <span className={store.authExpiringSoon ? 'ms-warn' : undefined}>
                          授权 {store.authExpiresAt}
                          {store.authExpiringSoon ? ' 到期' : ''}
                        </span>
                      </span>
                    </div>
                    <div className="ms-row__metric">
                      <span className="ms-num">{yuan(store.revenue)}</span>
                      <span className="ms-lbl">近 7 天核销</span>
                    </div>
                    <div className="ms-row__metric">
                      <span className="ms-num">{store.rating.toFixed(2)}</span>
                      <span className="ms-lbl">评分</span>
                    </div>
                    <Switch
                      checked={store.accepting}
                      onChange={() => readOnly('接单开关')}
                      label={`${store.name}接单`}
                    />
                    <Link className="ms-icon-link" to="/schedule" aria-label={`查看${store.name}排期`}>
                      <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        {CALENDAR_ICON}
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
                  <h2 className="ms-card__title">跨店统一设置</h2>
                  <p className="ms-card__meta">改动对 {stores.length} 家门店生效 · 只读</p>
                </div>
              </div>
              <div className="ms-card__body">
                <div className="ms-setting">
                  <div className="ms-setting__main">
                    <span className="ms-setting__name">统一营业时间</span>
                    <span className="ms-setting__hint">周一至周日，节假日自动顺延</span>
                  </div>
                  <span className="ms-setting__value ms-num">{settings.businessHours}</span>
                </div>
                <div className="ms-setting">
                  <div className="ms-setting__main">
                    <span className="ms-setting__name">提前停止接单</span>
                    <span className="ms-setting__hint">打烊前 {settings.cutOffMinutes} 分钟不再接收新预约</span>
                  </div>
                  <Switch
                    checked={settings.cutOffMinutes > 0}
                    onChange={() => readOnly('提前停止接单')}
                    label="提前停止接单"
                  />
                </div>
                <div className="ms-setting">
                  <div className="ms-setting__main">
                    <span className="ms-setting__name">差评即时提醒</span>
                    <span className="ms-setting__hint">低于 3 星推送到企业微信「门店运营」群</span>
                  </div>
                  <Switch
                    checked={settings.alertBadReview}
                    onChange={() => readOnly('差评即时提醒')}
                    label="差评即时提醒"
                  />
                </div>
                <div className="ms-setting">
                  <div className="ms-setting__main">
                    <span className="ms-setting__name">团购价格随基准店</span>
                    <span className="ms-setting__hint">以南山旗舰店为准；当前 {diffs} 处价格不一致</span>
                  </div>
                  <Switch
                    checked={settings.followBasePrice}
                    onChange={() => readOnly('价格跟随')}
                    label="团购价格随基准店"
                  />
                </div>
              </div>
            </section>

            <section className="ms-card">
              <div className="ms-card__head">
                <div>
                  <h2 className="ms-card__title">同步记录</h2>
                  <p className="ms-card__meta">近 24 小时</p>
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
          <span>接单开关关闭后，美团端仍可下单，但不会自动进入预约排期。</span>
          <span>数据来自美团经营宝</span>
        </p>
      </div>
    </>
  )
}
