import { useState } from 'react'
import { Link } from 'react-router-dom'
import { DataStamp, PageError, PageSkeleton } from '../components/AsyncState'
import { Segmented } from '../components/Segmented'
import { TrendChart } from '../components/TrendChart'
import { useOverview, useProducts, useReviews, useStores } from '../data/hooks'
import type { RangeKey } from '../data/types'
import { useToast } from '../store/ToastStore'

const CHEVRON_RIGHT = <path d="M9 6l6 6-6 6" />
const ARROW_RIGHT = <path d="M4 12h16M14 6l6 6-6 6" />
const ARROW_UP = <path d="M12 20V4M6 10l6-6 6 6" />

const RANGE_OPTIONS: ReadonlyArray<{ value: RangeKey; label: string }> = [
  { value: 'today', label: '今日' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
]

const yuan = (value: number) => `¥${Math.round(value).toLocaleString('zh-CN')}`

export function OverviewPage() {
  const { showToast } = useToast()
  const [range, setRange] = useState<RangeKey>('7d')
  const overview = useOverview(range)
  const storesQuery = useStores()
  const productsQuery = useProducts()
  const reviewsQuery = useReviews('pending')

  if (overview.isLoading || storesQuery.isLoading) return <PageSkeleton rows={4} />
  if (overview.isError || !overview.data) {
    return <PageError error={overview.error} onRetry={() => void overview.refetch()} />
  }

  const data = overview.data
  const allStores = storesQuery.data?.items ?? []
  const products = productsQuery.data?.items ?? []
  const lowStock = products.filter((item) => item.status === 'low').length
  const onSale = products.filter((item) => item.status === 'on').length
  const pendingReviews = reviewsQuery.data?.items.length ?? 0
  const rows = data.stores.length > 0 ? data.stores : allStores
  const withMetrics = rows.some((row) => row.exposure > 0 || row.revenue > 0)
  const maxRevenue = Math.max(1, ...rows.map((row) => row.revenue))

  return (
    <>
      <div className="ms-top">
        <div>
          <h1 className="ms-title">运营总览</h1>
          <p className="ms-sub">
            {data.sub}
            <DataStamp updatedAt={data.updatedAt} stale={data.partial} />
          </p>
        </div>
        <div className="ms-top__actions">
          <Segmented<RangeKey> value={range} options={RANGE_OPTIONS} onChange={setRange} ariaLabel="时间范围" />
          <button
            type="button"
            className="ts-btn ts-btn--secondary"
            onClick={() => showToast('只读模式：报表导出不会落盘')}
          >
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 4v11M7 10l5 5 5-5" />
              <path d="M4 19h16" />
            </svg>
            <span>导出报表</span>
          </button>
        </div>
      </div>

      <div className="ms-body">
        <section className="ms-kpis" aria-label="核心指标">
          {data.kpis.map((kpi) => (
            <div className="ms-kpi" key={kpi.label}>
              <span className="ms-kpi__label">{kpi.label}</span>
              <strong className="ms-kpi__value">
                {kpi.value}
                {kpi.unit ? <small>{kpi.unit}</small> : null}
              </strong>
              <span className="ms-kpi__delta">
                {kpi.showArrow ? (
                  <svg
                    className={`ts-icon ${kpi.tone === 'down' ? 'ms-down' : 'ms-up'}`}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    {ARROW_UP}
                  </svg>
                ) : null}
                {kpi.delta ? <span className={kpi.tone === 'down' ? 'ms-down' : 'ms-up'}>{kpi.delta}</span> : null}
                {kpi.note ? <span>{kpi.note}</span> : null}
              </span>
            </div>
          ))}
        </section>

        <div className="ms-split ms-split--trend">
          <section className="ms-card">
            <div className="ms-card__head">
              <div>
                <h2 className="ms-card__title">曝光人数趋势</h2>
                <p className="ms-card__meta">
                  {data.trend.points.length ? `近 ${data.trend.points.length} 天 · ${rows.length} 店合计` : '还没有趋势数据，点「立即同步」'}
                </p>
              </div>
              <div className="ms-legend">
                <span>
                  <i className="ms-key" />
                  周末
                </span>
              </div>
            </div>
            <div className="ms-card__body">
              <TrendChart series={data.trend} />
              <p className="ms-insight">
                口径：门店在列表页、APP 首页推荐被看到的用户数（含自然与广告流量，按用户去重）。
              </p>
            </div>
          </section>

          <section className="ms-card">
            <div className="ms-card__head">
              <div>
                <h2 className="ms-card__title">今日待办</h2>
                <p className="ms-card__meta">共 {lowStock + pendingReviews} 项 · 截至 {new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</p>
              </div>
            </div>
            <div className="ms-card__body">
              <div className="ms-todo">
                <Link className="ms-todo__item" to="/reviews">
                  <span className="ms-todo__count">{pendingReviews}</span>
                  <span className="ms-todo__text">
                    <span className="ms-todo__label">评价待回复</span>
                    <span className="ms-todo__hint">见评价管理</span>
                  </span>
                  <span className="ms-todo__arrow">
                    <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      {CHEVRON_RIGHT}
                    </svg>
                  </span>
                </Link>
                <Link className="ms-todo__item" to="/products">
                  <span className="ms-todo__count">{lowStock}</span>
                  <span className="ms-todo__text">
                    <span className="ms-todo__label">团购库存不足</span>
                    <span className="ms-todo__hint">在售 {onSale} 个套餐</span>
                  </span>
                  <span className="ms-todo__arrow">
                    <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      {CHEVRON_RIGHT}
                    </svg>
                  </span>
                </Link>
              </div>
            </div>
          </section>
        </div>

        <section className="ms-card">
          <div className="ms-card__head">
            <div>
              <h2 className="ms-card__title">门店表现</h2>
              <p className="ms-card__meta">
                近 7 天 · 按核销额排序
                {withMetrics ? '' : '（该账号在经营宝后台本身为 0）'}
              </p>
            </div>
            <Link className="ms-link" to="/stores">
              门店管理
              <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                {ARROW_RIGHT}
              </svg>
            </Link>
          </div>
          <div className="ms-card__body ms-card__body--flush ms-scroll">
            <table className="ms-table">
              <caption className="ms-sr">{rows.length} 家门店的曝光、点击率、到店、核销额</caption>
              <thead>
                <tr>
                  <th scope="col">门店</th>
                  <th scope="col" className="r">评分</th>
                  <th scope="col" className="r">曝光人数</th>
                  <th scope="col" className="r">曝光访问率</th>
                  <th scope="col" className="r">访问人数</th>
                  <th scope="col" className="r" style={{ width: '230px' }}>核销额</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((store, index) => (
                  <tr key={store.id}>
                    <td>
                      <span className="ms-store">
                        <span className="ms-store__name">
                          <span className="ms-rank">{String(index + 1).padStart(2, '0')}</span>
                          {store.name}
                        </span>
                        <span className="ms-store__meta">店号 {store.storeNo}</span>
                      </span>
                    </td>
                    <td className="r ms-num">{store.rating.toFixed(2)}</td>
                    <td className="r ms-num">{store.exposure.toLocaleString('zh-CN')}</td>
                    <td className="r ms-num">{store.ctr.toFixed(2)}%</td>
                    <td className="r ms-num">{store.visits.toLocaleString('zh-CN')}</td>
                    <td>
                      <span className="ms-bar-cell">
                        <span className="ms-bar">
                          <span className="ms-bar__fill" style={{ width: `${Math.round((store.revenue / maxRevenue) * 100)}%` }} />
                        </span>
                        <span className="ms-num">{yuan(store.revenue)}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="ms-total">
                  <td>{rows.length} 店合计</td>
                  <td className="r ms-num">—</td>
                  <td className="r ms-num">{rows.reduce((sum, row) => sum + row.exposure, 0).toLocaleString('zh-CN')}</td>
                  <td className="r ms-num">—</td>
                  <td className="r ms-num">{rows.reduce((sum, row) => sum + row.visits, 0).toLocaleString('zh-CN')}</td>
                  <td className="r ms-num">{yuan(rows.reduce((sum, row) => sum + row.revenue, 0))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        <p className="ms-foot">
          <span>口径：核销额与曝光人数来自经营宝「客流分析 + 核销分析」，与后台同区间数字一致。</span>
          <span>{data.partial ? '部分数据未同步' : '数据来自美团经营宝'}</span>
        </p>
      </div>
    </>
  )
}
