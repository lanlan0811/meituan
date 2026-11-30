import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Switch } from '../components/Switch'
import { countPriceDiffs } from '../data/mock'
import { useApp } from '../store/AppStore'

const CALENDAR_ICON = (
  <>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </>
)

const yuan = (value: number) => `¥${value.toLocaleString('zh-CN')}`

export function StoresPage() {
  const { stores, accepting, toggleAccepting, showToast, priceRows } = useApp()
  const [stopEarly, setStopEarly] = useState(true)
  const [alertBadReview, setAlertBadReview] = useState(true)
  const [followBase, setFollowBase] = useState(false)

  const expiringCount = stores.filter((store) => store.authExpiringSoon).length
  const diffs = countPriceDiffs(priceRows)

  return (
    <>
      <div className="ms-top">
        <div>
          <h1 className="ms-title">门店管理</h1>
          <p className="ms-sub">
            {stores.length} 家门店 · {expiringCount} 家授权 7 天内到期 · 账号由陈默管理
          </p>
        </div>
        <div className="ms-top__actions">
          <button
            type="button"
            className="ts-btn ts-btn--secondary"
            onClick={() => showToast(`${stores.length} 家门店已同步（本地演示，未请求美团）`)}
          >
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 11a8 8 0 1 0-2.3 5.7" />
              <path d="M20 4v7h-7" />
            </svg>
            <span>同步全部</span>
          </button>
          <button
            type="button"
            className="ts-btn ts-btn--primary"
            onClick={() => showToast('演示环境：新增门店需先在美团商家后台完成授权')}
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
              <button
                type="button"
                className="ts-btn ts-btn--sm ts-btn--ghost"
                onClick={() => showToast('已静默 24 小时提醒')}
              >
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
                <p className="ms-card__meta">按近 7 天核销额排序</p>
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
                      checked={Boolean(accepting[store.id])}
                      onChange={() => toggleAccepting(store.id)}
                      label={`${store.name}接单`}
                    />
                    <Link
                      className="ms-icon-link"
                      to="/schedule"
                      aria-label={`查看${store.name}排期`}
                    >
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
                  <p className="ms-card__meta">改动对 {stores.length} 家门店生效</p>
                </div>
              </div>
              <div className="ms-card__body">
                <div className="ms-setting">
                  <div className="ms-setting__main">
                    <span className="ms-setting__name">统一营业时间</span>
                    <span className="ms-setting__hint">周一至周日，节假日自动顺延</span>
                  </div>
                  <span className="ms-setting__value ms-num">09:00 – 20:00</span>
                </div>
                <div className="ms-setting">
                  <div className="ms-setting__main">
                    <span className="ms-setting__name">提前停止接单</span>
                    <span className="ms-setting__hint">打烊前 60 分钟不再接收新预约</span>
                  </div>
                  <Switch
                    checked={stopEarly}
                    onChange={(next) => {
                      setStopEarly(next)
                      showToast(`提前停止接单已${next ? '开启' : '关闭'}（对 5 家门店生效）`)
                    }}
                    label="提前停止接单"
                  />
                </div>
                <div className="ms-setting">
                  <div className="ms-setting__main">
                    <span className="ms-setting__name">差评即时提醒</span>
                    <span className="ms-setting__hint">低于 3 星推送到企业微信「门店运营」群</span>
                  </div>
                  <Switch
                    checked={alertBadReview}
                    onChange={(next) => {
                      setAlertBadReview(next)
                      showToast(`差评即时提醒已${next ? '开启' : '关闭'}`)
                    }}
                    label="差评即时提醒"
                  />
                </div>
                <div className="ms-setting">
                  <div className="ms-setting__main">
                    <span className="ms-setting__name">团购价格随基准店</span>
                    <span className="ms-setting__hint">
                      以南山旗舰店为准；当前 {diffs} 处价格不一致
                    </span>
                  </div>
                  <Switch
                    checked={followBase}
                    onChange={(next) => {
                      setFollowBase(next)
                      showToast(
                        next
                          ? '价格自动跟随已开启（演示环境不会真的改价）'
                          : '价格自动跟随已关闭',
                      )
                    }}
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
                  <div className="ms-log__item">
                    <span className="ms-log__time">17:30</span>
                    <span className="ms-log__text">5 家门店全部同步成功，耗时 12 秒</span>
                  </div>
                  <div className="ms-log__item">
                    <span className="ms-log__time">12:40</span>
                    <span className="ms-log__text">罗湖口岸店失败：美团返回「门店未授权」</span>
                  </div>
                  <div className="ms-log__item">
                    <span className="ms-log__time">09:10</span>
                    <span className="ms-log__text">5 家门店全部同步成功，耗时 11 秒</span>
                  </div>
                  <div className="ms-log__item">
                    <span className="ms-log__time">昨天 18:20</span>
                    <span className="ms-log__text">新增 2 条评价、7 笔核销</span>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>

        <p className="ms-foot">
          <span>接单开关关闭后，美团端仍可下单，但不会自动进入预约排期。</span>
          <span>示例数据</span>
        </p>
      </div>
    </>
  )
}
