import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Segmented } from '../components/Segmented'
import { DataStamp, PageError, PageSkeleton } from '../components/AsyncState'
import { TrendChart } from '../components/TrendChart'
import { useOverview, useProducts, useReviews, useSchedule } from '../data/hooks'
import type { RangeKey } from '../data/types'
import { useToast } from '../store/ToastStore'

const RANGE_OPTIONS: ReadonlyArray<{ value: RangeKey; label: string }> = [
  { value: 'today', label: '今日' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
]

const RANGE_LABEL: Record<RangeKey, string> = { today: '今日', '7d': '近 7 天', '30d': '近 30 天' }

const yuan = (value: number) => `¥${Math.round(value).toLocaleString('zh-CN')}`

const ARROW_UP = <path d="M12 20V4M6 10l6-6 6 6" />
const CHEVRON_RIGHT = <path d="M9 6l6 6-6 6" />
const ARROW_RIGHT = <path d="M4 12h16M14 6l6 6-6 6" />

export function OverviewPage() {
  const { showToast } = useToast()
  const [range, setRange] = useState<RangeKey>('7d')
  const overview = useOverview(range)
  const products = useProducts()
  const reviews = useReviews('pending')
  const schedule = useSchedule(0)

  const data = overview.data
  const stores = data?.stores ?? []

  const rows = useMemo(() => {
    const maxRevenue = Math.max(1, ...stores.map((store) => store.revenue))
    return stores.map((store, index) => ({
      ...store,
      rank: String(index + 1).padStart(2, '0'),
      width: Math.round((store.revenue / maxRevenue) * 100),
    }))
  }, [stores])

  const totals = useMemo(
    () =>
      rows.reduce(
        (acc, store) => ({
          revenue: acc.revenue + store.revenue,
          exposure: acc.exposure + store.exposure,
          visits: acc.visits + store.visits,
          rating: acc.rating + store.rating,
        }),
        { revenue: 0, exposure: 0, visits: 0, rating: 0 },
      ),
    [rows],
  )

  if (overview.isLoading) return <PageSkeleton rows={4} />
  if (overview.isError || !data) {
    return <PageError error={overview.error} onRetry={() => void overview.refetch()} />
  }

  const expiring = stores.filter((store) => store.authExpiringSoon).length
  const lowStock = products.data?.items.filter((item) => item.status === 'low').length ?? 0
  const pendingTotal = schedule.data?.pendingTotal ?? 0
  const reviewsPending = reviews.data?.items.length ?? 0
  const todoTotal = reviewsPending + pendingTotal + lowStock + expiring
  const label = RANGE_LABEL[range]

  return (
    <>
      <div className="ms-top">
        <div>
          <h1 className="ms-title">运营总览</h1>
          <p className="ms-sub">{data.sub}</p>
        </div>
        <div className="ms-top__actions">
          <Segmented<RangeKey>
            value={range}
            options={RANGE_OPTIONS}
            onChange={setRange}
            ariaLabel="时间范围"
          />
          <button
            type="button"
            className="ts-btn ts-btn--secondary"
            onClick={() => showToast(`${label}报表已生成（只读模式，不落盘）`)}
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
                  <svg className={`ts-icon ${kpi.tone === 'down' ? 'ms-down' : 'ms-up'}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    {ARROW_UP}
                  </svg>
                ) : null}
                <span className={kpi.tone === 'down' ? 'ms-down' : 'ms-up'}>{kpi.delta}</span>
                <span>{kpi.note}</span>
              </span>
            </div>
          ))}
        </section>

        <div className="ms-split ms-split--trend">
          <section className="ms-card">
            <div className="ms-card__head">
              <div>
                <h2 className="ms-card__title">核销额趋势</h2>
                <p className="ms-card__meta">
                  {data.trend.points.length ? `近 ${data.trend.points.length} 天 · ${stores.length} 店合计` : '暂无趋势数据（交易分析未接入）'}
                  <DataStamp updatedAt={data.updatedAt} stale={data.partial} />
                </p>
              </div>
              <div className="ms-legend"><span><i className="ms-key" />周末</span></div>
            </div>
            <div className="ms-card__body">
              <TrendChart series={data.trend} />
              <p className="ms-insight">
                共 {stores.length} 家门店 · 数据来自美团经营宝；交易指标接入后这里会显示趋势解读。
              </p>
            </div>
          </section>

          <section className="ms-card">
            <div className="ms-card__head">
              <div>
                <h2 className="ms-card__title">今日待办</h2>
                <p className="ms-card__meta">共 {todoTotal} 项 · 截至 {new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</p>
              </div>
            </div>
            <div className="ms-card__body">
              <div className="ms-todo">
                <Link className="ms-todo__item" to="/reviews">
                  <span className="ms-todo__count">{reviewsPending}</span>
                  <span className="ms-todo__text">
                    <span className="ms-todo__label">差评待回复</span>
                    <span className="ms-todo__hint">均在 24 小时内 · 影响门店分</span>
                  </span>
                  <span className="ms-todo__arrow">
                    <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      {CHEVRON_RIGHT}
                    </svg>
                  </span>
                </Link>
                <Link className="ms-todo__item" to="/schedule">
                  <span className="ms-todo__count">{pendingTotal}</span>
                  <span className="ms-todo__text">
                    <span className="ms-todo__label">预约待确认</span>
                    <span className="ms-todo__hint">{pendingTotal} 条待确认</span>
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
                    <span className="ms-todo__hint">低于 10 份的套餐 {lowStock} 个</span>
                  </span>
                  <span className="ms-todo__arrow">
                    <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      {CHEVRON_RIGHT}
                    </svg>
                  </span>
                </Link>
                <Link className="ms-todo__item" to="/stores">
                  <span className="ms-todo__count">{expiring}</span>
                  <span className="ms-todo__text">
                    <span className="ms-todo__label">授权 7 天内到期</span>
                    <span className="ms-todo__hint">{expiring} 家门店需要续期</span>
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
              <p className="ms-card__meta">{label} · 按核销额排序</p>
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
              <caption className="ms-sr">{label} 5 家门店的曝光、点击率、到店、核销额与环比</caption>
              <thead>
                <tr>
                  <th scope="col">门店</th>
                  <th scope="col" className="r">评分</th>
                  <th scope="col" className="r">曝光</th>
                  <th scope="col" className="r">点击率</th>
                  <th scope="col" className="r">到店</th>
                  <th scope="col" className="r" style={{ width: '250px' }}>核销额</th>
                  <th scope="col" className="r">环比</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((store) => (
                  <tr key={store.id}>
                    <td>
                      <span className="ms-store">
                        <span className="ms-store__name">
                          <span className="ms-rank">{store.rank}</span>
                          {store.name}
                        </span>
                        <span className="ms-store__meta">{store.district} · 营业中</span>
                      </span>
                    </td>
                    <td className="r ms-num">{store.rating.toFixed(2)}</td>
                    <td className="r ms-num">{Math.round(store.exposure).toLocaleString('zh-CN')}</td>
                    <td className="r ms-num">{store.ctr.toFixed(1)}%</td>
                    <td className="r ms-num">{Math.round(store.visits)}</td>
                    <td>
                      <span className="ms-bar-cell">
                        <span className="ms-bar">
                          <span className="ms-bar__fill" style={{ width: `${store.width}%` }} />
                        </span>
                        <span className="ms-num">{yuan(store.revenue)}</span>
                      </span>
                    </td>
                    <td className={`r ms-num ${store.mom >= 0 ? 'ms-up' : 'ms-down'}`}>
                      {store.mom >= 0 ? '+' : ''}
                      {store.mom.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="ms-total">
                  <td>{stores.length} 店合计</td>
                  <td className="r ms-num">{(totals.rating / Math.max(1, rows.length)).toFixed(2)}</td>
                  <td className="r ms-num">{Math.round(totals.exposure).toLocaleString('zh-CN')}</td>
                  <td className="r ms-num">5.6%</td>
                  <td className="r ms-num">{Math.round(totals.visits)}</td>
                  <td className="r ms-num">{yuan(totals.revenue)}</td>
                  <td className="r">—</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        <p className="ms-foot">
          <span>共 {stores.length} 家门店 · 交易指标接入后这里会显示门店对比与建议。</span>
          <span>{data.partial ? '部分数据未接入' : '数据来自美团经营宝'}</span>
        </p>
      </div>
    </>
  )
}
