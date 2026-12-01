import { Link } from 'react-router-dom'
import { DataStamp, PageError, PageSkeleton } from '../components/AsyncState'
import { useProducts, useReviews, useStores } from '../data/hooks'
import { useToast } from '../store/ToastStore'

const CHEVRON_RIGHT = <path d="M9 6l6 6-6 6" />
const ARROW_RIGHT = <path d="M4 12h16M14 6l6 6-6 6" />

export function OverviewPage() {
  const { showToast } = useToast()
  const storesQuery = useStores()
  const reviewsQuery = useReviews('pending')
  const productsQuery = useProducts()

  if (storesQuery.isLoading || reviewsQuery.isLoading || productsQuery.isLoading) {
    return <PageSkeleton rows={4} />
  }
  if (storesQuery.isError || reviewsQuery.isError || productsQuery.isError) {
    return (
      <PageError
        error={storesQuery.error ?? reviewsQuery.error ?? productsQuery.error}
        onRetry={() => {
          void storesQuery.refetch()
          void reviewsQuery.refetch()
          void productsQuery.refetch()
        }}
      />
    )
  }

  const stores = storesQuery.data?.items ?? []
  const reviews = reviewsQuery.data
  const products = productsQuery.data?.items ?? []
  const summary = reviews?.summary ?? { score: 0, total: 0, bad: 0, replied: 0, replyRate: 0 }
  const pendingTotal = reviews?.items.length ?? 0
  const lowStock = products.filter((item) => item.status === 'low').length
  const onSale = products.filter((item) => item.status === 'on').length
  const dist = reviews?.dist ?? []
  const distMax = Math.max(1, ...dist.map((item) => item.count))
  const updatedAt = [reviews?.updatedAt, productsQuery.data?.updatedAt, storesQuery.data?.updatedAt]
    .filter(Boolean)
    .sort()
    .at(-1)

  return (
    <>
      <div className="ms-top">
        <div>
          <h1 className="ms-title">运营总览</h1>
          <p className="ms-sub">
            {stores.length} 家门店 · 数据来自美团经营宝
            <DataStamp updatedAt={updatedAt ?? ''} />
          </p>
        </div>
        <div className="ms-top__actions">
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
          <div className="ms-kpi">
            <span className="ms-kpi__label">平均评分</span>
            <strong className="ms-kpi__value">{summary.score.toFixed(2)}</strong>
            <span className="ms-kpi__delta">
              <span>{stores.length} 家门店综合</span>
            </span>
          </div>
          <div className="ms-kpi">
            <span className="ms-kpi__label">评价总数</span>
            <strong className="ms-kpi__value">{summary.total}</strong>
            <span className="ms-kpi__delta">
              <span>近 30 天口径</span>
            </span>
          </div>
          <div className="ms-kpi">
            <span className="ms-kpi__label">待回复</span>
            <strong className="ms-kpi__value">{pendingTotal}</strong>
            <span className="ms-kpi__delta">
              <span>差评 {summary.bad} 条 · 回复率 {summary.replyRate}%</span>
            </span>
          </div>
          <div className="ms-kpi">
            <span className="ms-kpi__label">在售套餐</span>
            <strong className="ms-kpi__value">{onSale}</strong>
            <span className="ms-kpi__delta">
              <span>库存预警 {lowStock} 个</span>
            </span>
          </div>
        </section>

        <div className="ms-split ms-split--trend">
          <section className="ms-card">
            <div className="ms-card__head">
              <div>
                <h2 className="ms-card__title">星级分布</h2>
                <p className="ms-card__meta">共 {summary.total} 条评价 · 已回复 {summary.replied} 条</p>
              </div>
              <Link className="ms-link" to="/reviews">
                评价管理
                <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  {ARROW_RIGHT}
                </svg>
              </Link>
            </div>
            <div className="ms-card__body">
              <div className="ms-dist">
                {dist.map((item) => (
                  <div className="ms-dist__row" key={item.star}>
                    <span className="ms-dist__label">{item.star} 星</span>
                    <span className="ms-bar">
                      <span className="ms-bar__fill" style={{ width: `${(item.count / distMax) * 100}%` }} />
                    </span>
                    <span className="ms-dist__num">{item.count}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="ms-card">
            <div className="ms-card__head">
              <div>
                <h2 className="ms-card__title">今日待办</h2>
                <p className="ms-card__meta">
                  共 {pendingTotal + lowStock} 项 · 截至{' '}
                  {new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
                </p>
              </div>
            </div>
            <div className="ms-card__body">
              <div className="ms-todo">
                <Link className="ms-todo__item" to="/reviews">
                  <span className="ms-todo__count">{pendingTotal}</span>
                  <span className="ms-todo__text">
                    <span className="ms-todo__label">评价待回复</span>
                    <span className="ms-todo__hint">差评 {summary.bad} 条</span>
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
              </div>
            </div>
          </section>
        </div>

        <section className="ms-card">
          <div className="ms-card__head">
            <div>
              <h2 className="ms-card__title">门店评分</h2>
              <p className="ms-card__meta">{stores.length} 家门店 · 评分来自经营宝评价数据</p>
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
              <caption className="ms-sr">{stores.length} 家门店的评分与地区</caption>
              <thead>
                <tr>
                  <th scope="col">门店</th>
                  <th scope="col" className="r">评分</th>
                  <th scope="col">城市 / 地址</th>
                </tr>
              </thead>
              <tbody>
                {stores.map((store) => (
                  <tr key={store.id}>
                    <td>
                      <span className="ms-store">
                        <span className="ms-store__name">{store.name}</span>
                        <span className="ms-store__meta">门店号 {store.storeNo}</span>
                      </span>
                    </td>
                    <td className="r ms-num">{store.rating.toFixed(2)}</td>
                    <td className="ms-num">{store.district || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <p className="ms-foot">
          <span>数据口径：评价与门店来自经营宝 · 团购商品来自商品列表</span>
          <span>数据来自美团经营宝</span>
        </p>
      </div>
    </>
  )
}
