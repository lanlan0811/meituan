import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Segmented } from '../components/Segmented'
import { KPIS, PRODUCTS, RANGE_META } from '../data/mock'
import type { RangeKey } from '../data/types'
import { useApp } from '../store/AppStore'

const RANGE_OPTIONS: ReadonlyArray<{ value: RangeKey; label: string }> = [
  { value: 'today', label: '今日' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
]

/** 门店明细只有近 7 天口径，其余范围按 KPI 总额等比折算（演示数据，避免「切了范围数字不动」） */
const RANGE_SCALE: Record<RangeKey, number> = {
  today: 32_180 / 218_240,
  '7d': 1,
  '30d': 892_460 / 218_240,
}

const yuan = (value: number) => `¥${Math.round(value).toLocaleString('zh-CN')}`

const ARROW_UP = <path d="M12 20V4M6 10l6-6 6 6" />
const CHEVRON_RIGHT = <path d="M9 6l6 6-6 6" />
const ARROW_RIGHT = <path d="M4 12h16M14 6l6 6-6 6" />

export function OverviewPage() {
  const { stores, reviewsPending, pendingTotal, showToast } = useApp()
  const [range, setRange] = useState<RangeKey>('7d')

  const kpis = KPIS[range]
  const meta = RANGE_META[range]
  const scale = RANGE_SCALE[range]
  const expiring = stores.filter((store) => store.authExpiringSoon).length
  const lowStock = PRODUCTS.filter((item) => item.status === 'low').length

  const rows = useMemo(() => {
    const scaled = stores.map((store) => ({
      ...store,
      revenue: store.revenue * scale,
      exposure: store.exposure * scale,
      visits: store.visits * scale,
    }))
    const maxRevenue = Math.max(...scaled.map((store) => store.revenue))
    return scaled.map((store, index) => ({
      ...store,
      rank: String(index + 1).padStart(2, '0'),
      width: Math.round((store.revenue / maxRevenue) * 100),
    }))
  }, [stores, scale])

  const totals = rows.reduce(
    (acc, store) => ({
      revenue: acc.revenue + store.revenue,
      exposure: acc.exposure + store.exposure,
      visits: acc.visits + store.visits,
      rating: acc.rating + store.rating,
    }),
    { revenue: 0, exposure: 0, visits: 0, rating: 0 },
  )

  const todoTotal = reviewsPending.length + pendingTotal + lowStock + expiring

  return (
    <>
      <div className="ms-top">
        <div>
          <h1 className="ms-title">运营总览</h1>
          <p className="ms-sub">{meta.sub}</p>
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
            onClick={() => showToast(`${meta.label}报表已生成（演示环境不落盘）`)}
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
          {kpis.map((kpi) => (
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
                  近 14 天 · 5 店合计
                </p>
              </div>
              <div className="ms-legend"><span><i className="ms-key" />周末</span></div>
            </div>
            <div className="ms-card__body">
              <div className="ms-chart-wrap">
                <svg className="ms-chart" viewBox="0 0 720 210" role="img" aria-label="近 14 天 5 店合计核销额折线图：周末明显高于工作日，今日 3.13 万元">
                  <defs>
                    <linearGradient id="ms-fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stopColor="var(--ts-color-action-primary)" stopOpacity="0.16" />
                      <stop offset="1" stopColor="var(--ts-color-action-primary)" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <rect x="232" y="10" width="92" height="166" fill="var(--ts-color-bg-sunken)" />
                  <rect x="596" y="10" width="92" height="166" fill="var(--ts-color-bg-sunken)" />
                  <g stroke="var(--ts-color-border-subtle)" strokeWidth="1">
                    <line x1="44" y1="164" x2="720" y2="164" />
                    <line x1="44" y1="107" x2="720" y2="107" />
                    <line x1="44" y1="49" x2="720" y2="49" />
                  </g>
                  <g fill="var(--ts-color-text-muted)" fontFamily="var(--ts-font-mono)" fontSize="10" textAnchor="end">
                    <text x="36" y="168">25k</text>
                    <text x="36" y="111">30k</text>
                    <text x="36" y="53">35k</text>
                  </g>
                  <path d="M44 137 L96 144 L148 129 L200 111 L252 58 L304 48 L356 131 L408 134 L460 123 L512 109 L564 102 L616 50 L668 42 L720 92 L720 164 L44 164 Z" fill="url(#ms-fill)" />
                  <path d="M44 137 L96 144 L148 129 L200 111 L252 58 L304 48 L356 131 L408 134 L460 123 L512 109 L564 102 L616 50 L668 42 L720 92" fill="none" stroke="var(--ts-color-action-primary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  <circle cx="720" cy="92" r="3.5" fill="var(--ts-color-action-primary)" />
                  <text x="714" y="80" textAnchor="end" fontFamily="var(--ts-font-mono)" fontSize="10" fill="var(--ts-color-text-primary)">31.3k</text>
                  <g fill="var(--ts-color-text-muted)" fontFamily="var(--ts-font-mono)" fontSize="10">
                    <text x="44" y="196">11/17</text>
                    <text x="200" y="196">11/20</text>
                    <text x="356" y="196">11/23</text>
                    <text x="512" y="196">11/26</text>
                    <text x="716" y="196" textAnchor="end" fill="var(--ts-color-text-primary)">今日</text>
                  </g>
                </svg>
              </div>
              <p className="ms-insight">
                周末日均 <span className="ms-num">¥35,250</span>，比工作日高 22%；南山与福田贡献了近 7 天核销额的 55%。
              </p>
            </div>
          </section>

          <section className="ms-card">
            <div className="ms-card__head">
              <div>
                <h2 className="ms-card__title">今日待办</h2>
                <p className="ms-card__meta">共 {todoTotal} 项 · 截至 17:30</p>
              </div>
            </div>
            <div className="ms-card__body">
              <div className="ms-todo">
                <Link className="ms-todo__item" to="/reviews">
                  <span className="ms-todo__count">{reviewsPending.length}</span>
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
                    <span className="ms-todo__hint">最早 14:00 · 南山旗舰店</span>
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
                    <span className="ms-todo__hint">种植牙 6 份 · 补牙 9 份</span>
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
                    <span className="ms-todo__hint">到期后停止接单与核销同步</span>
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
              <p className="ms-card__meta">{meta.label} · 按核销额排序</p>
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
              <caption className="ms-sr">{meta.label} 5 家门店的曝光、点击率、到店、核销额与环比</caption>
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
                  <td>5 店合计</td>
                  <td className="r ms-num">{(totals.rating / rows.length).toFixed(2)}</td>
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
          <span>龙华壹城店点击率 3.7%，为 5 店最低，建议检查团购主图与起送价。</span>
          <span>示例数据</span>
        </p>
      </div>
    </>
  )
}
