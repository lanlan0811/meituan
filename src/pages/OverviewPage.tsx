import { useState } from 'react'
import { Link } from 'react-router-dom'
import { DataStamp, PageError, PageSkeleton } from '../components/AsyncState'
import { Segmented } from '../components/Segmented'
import { TrendChart } from '../components/TrendChart'
import { api } from '../data/api'
import { describeError, downloadTextFile } from '../data/client'
import { useOverview, useProducts, useReviews } from '../data/hooks'
import type { RangeKey } from '../data/types'
import { useScopedStore } from '../store/StoreScopeStore'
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
  const [exporting, setExporting] = useState(false)
  const scope = useScopedStore()
  const overview = useOverview(range, scope.activeId)
  const productsQuery = useProducts()
  const reviewsQuery = useReviews('pending', scope.activeId)

  const exportCsv = async () => {
    if (exporting) return
    setExporting(true)
    try {
      const csv = await api.overviewCsv(range, scope.activeId)
      const now = new Date()
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
      const filename = `overview-${range}-${stamp}.csv`
      downloadTextFile(filename, csv)
      showToast(`已导出 ${filename}`)
    } catch (error) {
      showToast(describeError(error, '导出失败'))
    } finally {
      setExporting(false)
    }
  }

  if (overview.isLoading || scope.loading) return <PageSkeleton rows={4} />
  if (overview.isError || !overview.data) {
    return <PageError error={overview.error} onRetry={() => void overview.refetch()} />
  }

  const data = overview.data
  const scoped = Boolean(data.scope)
  const products = productsQuery.data?.items ?? []
  const lowStock = products.filter((item) => item.status === 'low').length
  const onSale = products.filter((item) => item.status === 'on').length
  const pendingReviews = reviewsQuery.data?.items.length ?? 0
  // 按店筛选时只认服务端返回的门店行；没有门店维度数据就展示空态，不能回退全部门店
  const rows = scoped ? data.stores : data.stores.length > 0 ? data.stores : scope.stores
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
            onClick={() => void exportCsv()}
            disabled={exporting}
          >
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 4v11M7 10l5 5 5-5" />
              <path d="M4 19h16" />
            </svg>
            <span>{exporting ? '导出中…' : '导出报表'}</span>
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

        {data.scope && !data.scope.metrics ? (
          <div className="ms-notice">
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7v6M12 16.5v.5" />
            </svg>
            <div className="ms-notice__text">
              <span className="ms-notice__title">该时间范围没有门店维度数据</span>
              <span className="ms-notice__hint">
                经营宝当前只提供近 7 天的门店维度指标；单店 KPI 与趋势请切到近 7 天查看。
              </span>
            </div>
            {range !== '7d' ? (
              <div className="ms-notice__actions">
                <button type="button" className="ts-btn ts-btn--sm ts-btn--secondary" onClick={() => setRange('7d')}>
                  切到近 7 天
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="ms-split ms-split--trend">
          <section className="ms-card">
            <div className="ms-card__head">
              <div>
                <h2 className="ms-card__title">曝光人数趋势</h2>
                <p className="ms-card__meta">
                  {data.scope && !data.scope.trend
                    ? `${data.scope.storeName} · 暂无门店维度趋势`
                    : data.trend.points.length
                      ? `近 ${data.trend.points.length} 天 · ${scoped ? data.scope?.storeName : `${rows.length} 店合计`}`
                      : '还没有趋势数据，点「立即同步」'}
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
              {data.scope && !data.scope.trend ? (
                <div className="ms-chart-empty">
                  经营宝暂未提供门店维度趋势；切回「全部门店」可以看 5 店合计趋势。
                </div>
              ) : (
                <TrendChart series={data.trend} />
              )}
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
                    <span className="ms-todo__hint">
                      {scoped ? '全部门店 · ' : ''}在售 {onSale} 个套餐
                    </span>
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
                {scoped && !data.scope?.metrics
                  ? '该时间范围暂无门店维度数据'
                  : `近 7 天 · 按核销额排序${withMetrics ? '' : '（该账号在经营宝后台本身为 0）'}`}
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
              <caption className="ms-sr">
                {rows.length ? `${rows.length} 家门店的曝光、点击率、到店、核销额` : '暂无门店维度数据'}
              </caption>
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
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="ms-empty">
                      该时间范围经营宝没有返回门店维度指标，切到「近 7 天」或「全部门店」查看。
                    </td>
                  </tr>
                ) : null}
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
              {!scoped && rows.length > 0 ? (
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
              ) : null}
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
