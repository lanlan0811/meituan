import { useState } from 'react'
import { DataStamp, PageError, PageSkeleton } from '../components/AsyncState'
import { Tabs } from '../components/Tabs'
import { usePrices, useProducts, useStores } from '../data/hooks'
import { formatPrice } from '../data/mock'
import { runSyncFlow } from '../data/api'
import { ApiError } from '../data/client'
import { useToast } from '../store/ToastStore'

type TabKey = 'list' | 'matrix'

/** 库存预警的拆分说明（门店维度，演示数据） */
const STOCK_BREAKDOWN: Record<string, string> = {
  p3: '罗湖 4 份 · 福田 3 份 · 南山 2 份',
  p6: '南山 4 份 · 宝安 2 份 · 其余门店未上架',
}

export function ProductsPage() {
  const { showToast } = useToast()
  const [tab, setTab] = useState<TabKey>('list')
  const [syncing, setSyncing] = useState(false)
  const productsQuery = useProducts()
  const pricesQuery = usePrices()
  const storesQuery = useStores()

  if (productsQuery.isLoading || pricesQuery.isLoading) return <PageSkeleton rows={6} />
  if (productsQuery.isError || pricesQuery.isError || !productsQuery.data || !pricesQuery.data) {
    return (
      <PageError
        error={productsQuery.error ?? pricesQuery.error}
        onRetry={() => {
          void productsQuery.refetch()
          void pricesQuery.refetch()
        }}
      />
    )
  }

  const products = productsQuery.data.items
  const prices = pricesQuery.data
  const priceRows = prices.rows
  const onSale = products.filter((item) => item.status === 'on').length
  // 库存预警按剩余份数升序：越少越靠前，方便先处理
  const lowStock = products
    .filter((item) => item.status === 'low')
    .sort((a, b) => (a.stock ?? Number.MAX_SAFE_INTEGER) - (b.stock ?? Number.MAX_SAFE_INTEGER))
  
  const storeCount = storesQuery.data?.items.length ?? 0
  const diffs = prices.diffs
  const gap = prices.maxGap
  const readOnly = (what: string) => showToast(`只读模式：${what}不会提交到美团`)

  const syncNow = async () => {
    if (syncing) return
    setSyncing(true)
    try {
      const run = await runSyncFlow()
      const failure = run.modules.find((item) => item.error)?.error
      showToast(run.status === 'failed' ? failure ?? '同步失败' : `已同步 ${run.modules.length} 个模块`)
      await productsQuery.refetch()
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
          <h1 className="ms-title">团购商品</h1>
          <p className="ms-sub">
            {products.length} 个套餐 · 覆盖 {storeCount} 家门店 · {lowStock.length} 个库存预警
          </p>
        </div>
        <div className="ms-top__actions">
          <button
            type="button"
            className="ts-btn ts-btn--secondary"
            onClick={() => void syncNow()}
            disabled={syncing}
          >
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 11a8 8 0 1 0-2.3 5.7" />
              <path d="M20 4v7h-7" />
            </svg>
            <span>{syncing ? '同步中…' : '同步商品'}</span>
          </button>
          <button
            type="button"
            className="ts-btn ts-btn--primary"
            onClick={() => readOnly('新建套餐')}
          >
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
            <span>新建套餐</span>
          </button>
        </div>
      </div>

      <div className="ms-body">
        <section className="ms-stats" aria-label="商品概览">
          <div className="ms-stat">
            <span className="ms-stat__value">{products.length}</span>
            <span className="ms-stat__label">个套餐</span>
          </div>
          <div className="ms-stat">
            <span className="ms-stat__value">{onSale}</span>
            <span className="ms-stat__label">在售</span>
          </div>
          <div className="ms-stat">
            <span className="ms-stat__value">{lowStock.length}</span>
            <span className="ms-stat__label">库存预警</span>
          </div>
          <div className="ms-stat">
            <span className="ms-stat__value">{storeCount}</span>
            <span className="ms-stat__label">门店覆盖</span>
          </div>
        </section>

        <div className="ts-i-tabs ms-tabs">
          <Tabs<TabKey>
            value={tab}
            onChange={setTab}
            ariaLabel="商品视图"
            tabs={[
              { value: 'list', label: '套餐列表' },
              { value: 'matrix', label: '门店价格矩阵' },
            ]}
          />

          {tab === 'list' ? (
            <section className="ts-i-tabs__panel" role="tabpanel">
              <div className="ms-split" style={{ gridTemplateColumns: 'minmax(0,1fr)', gap: 'var(--ts-space-4)' }}>
                <section className="ms-card">
                  <div className="ms-card__head">
                    <div>
                      <h2 className="ms-card__title">在售套餐</h2>
                      <p className="ms-card__meta">
                        共 {onSale} 个在售套餐
                        <DataStamp updatedAt={productsQuery.data.updatedAt} />
                      </p>
                    </div>
                    <span className="ts-badge">库存为门店可核销余量</span>
                  </div>
                  <div className="ms-card__body ms-scroll" style={{ paddingLeft: '0', paddingRight: '0', paddingBottom: '0' }}>
                    <table className="ms-table">
                      <caption className="ms-sr">
                        {products.length} 个团购套餐的售价、销量、库存与门店覆盖
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">套餐</th>
                          <th scope="col" className="r">售价</th>
                          <th scope="col" className="r">累计售出</th>
                          <th scope="col" className="r">库存</th>
                          <th scope="col">门店覆盖</th>
                          <th scope="col">状态</th>
                          <th scope="col" className="r">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {products.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="ms-empty">
                              经营宝暂未提供团购商品数据（该模块未接入）
                            </td>
                          </tr>
                        ) : (
                          products.map((product) => (
                            <tr key={product.id}>
                              <td>
                                <span className="ms-prod">
                                  <span className="ms-prod__name">{product.name}</span>
                                  <span className="ms-prod__meta">{product.meta}</span>
                                </span>
                              </td>
                              <td className="r ms-price">{formatPrice(product.price)}</td>
                              <td className="r ms-num">{product.sold}</td>
                              <td className="r ms-num">{product.stock === null ? '不限' : product.stock}</td>
                              <td>
                                <span className="ms-cover">
                                  {Array.from({ length: Math.max(storeCount, 1) }, (_, index) => (
                                    <i key={index} className={index < product.coverage ? undefined : 'is-off'} />
                                  ))}
                                  <span className="ms-cover__num">{product.coverage}/{storeCount || product.coverage}</span>
                                </span>
                              </td>
                              <td>
                                {product.status === 'low' ? (
                                  <span className="ts-badge ts-badge--warning">库存预警</span>
                                ) : (
                                  <span className="ts-badge ts-badge--success">在售</span>
                                )}
                              </td>
                              <td className="r">
                                <button
                                  type="button"
                                  className="ts-btn ts-btn--sm ts-btn--ghost"
                                  onClick={() => readOnly(`编辑「${product.name}」`)}
                                >
                                  编辑
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                <div className="ms-split ms-split--two">
                  <section className="ms-card">
                    <div className="ms-card__head">
                      <div>
                        <h2 className="ms-card__title">库存预警</h2>
                        <p className="ms-card__meta">低于 10 份自动提醒</p>
                      </div>
                    </div>
                    <div className="ms-card__body">
                      <div className="ms-warn-list">
                        {lowStock.map((product) => (
                          <div className="ms-warn-item" key={product.id}>
                            <div className="ms-warn-item__main">
                              <span className="ms-warn-item__name">{product.name}</span>
                              <span className="ms-warn-item__meta">
                                {STOCK_BREAKDOWN[product.id] ?? '按门店统计'}
                              </span>
                            </div>
                            <span className="ms-warn-item__num">剩 {product.stock} 份</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </section>

                  <section className="ms-card">
                    <div className="ms-card__head">
                      <div>
                        <h2 className="ms-card__title">上架建议</h2>
                        <p className="ms-card__meta">按门店核销价</p>
                      </div>
                    </div>
                    <div className="ms-card__body">
                      <div className="ms-warn-list">
                        <div className="ms-warn-item">
                          <div className="ms-warn-item__main">
                            <span className="ms-warn-item__name">儿童全口涂氟</span>
                            <span className="ms-warn-item__meta">龙华壹城店未上架，同商圈月均核销 92 单</span>
                          </div>
                          <button
                            type="button"
                            className="ts-btn ts-btn--sm ts-btn--secondary"
                            onClick={() => readOnly('上架')}
                          >
                            上架
                          </button>
                        </div>
                        <div className="ms-warn-item">
                          <div className="ms-warn-item__main">
                            <span className="ms-warn-item__name">韩国进口种植牙（1 颗）</span>
                            <span className="ms-warn-item__meta">福田、罗湖未上架，需先确认种植医生排班</span>
                          </div>
                          <button
                            type="button"
                            className="ts-btn ts-btn--sm ts-btn--secondary"
                            onClick={() => readOnly('查看上架条件')}
                          >
                            查看
                          </button>
                        </div>
                      </div>
                    </div>
                  </section>
                </div>
              </div>
            </section>
          ) : (
            <section className="ts-i-tabs__panel" role="tabpanel">
              <section className="ms-card">
                <div className="ms-align">
                  <span>
                    <strong>{diffs} 处</strong> 价格与南山旗舰店不一致，最高相差{' '}
                    <strong>{formatPrice(gap)}</strong>
                  </span>
                  <button
                    type="button"
                    className="ts-btn ts-btn--sm ts-btn--primary"
                    onClick={() => readOnly('一键对齐')}
                    disabled={diffs === 0}
                  >
                    以基准店对齐
                  </button>
                </div>
                <div className="ms-card__body ms-scroll" style={{ padding: '0 0 var(--ts-space-4)' }}>
                  <table className="ms-matrix">
                    <caption className="ms-sr">
                      {priceRows.length} 个套餐在 5 家门店的在售价格，标记与南山旗舰店基准价的差异
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">套餐 / 基准价</th>
                        {prices.stores.map((store, index) => (
                          <th scope="col" className={index === 0 ? 'is-base' : undefined} key={store}>
                            {store}
                            <span>{index === 0 ? '基准' : prices.storeNos[index]}</span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {priceRows.map((row) => (
                        <tr key={row.id}>
                          <td>
                            <span className="ms-prod">
                              <span className="ms-prod__name">{row.name}</span>
                              <span className="ms-prod__meta">基准 {formatPrice(row.basePrice)}</span>
                            </span>
                          </td>
                          {row.stores.map((price, index) => (
                            <td key={`${row.id}-${prices.stores[index]}`}>
                              {price === null ? (
                                <span className="ms-price ms-price--off">未上架</span>
                              ) : price === row.basePrice ? (
                                <span className="ms-price">{formatPrice(price)}</span>
                              ) : (
                                <span className="ms-price ms-price--diff">{formatPrice(price)}</span>
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="ms-note" style={{ padding: '0 var(--ts-space-5)' }}>
                    橙色为与基准店不一致的价格。对齐只改团购页售价，不改门店线下价目表。
                  </p>
                </div>
              </section>
            </section>
          )}
        </div>

        <p className="ms-foot">
          <span>美团团购价格按门店独立维护，改价需门店账号二次确认；只读模式不会提交改价。</span>
          <span>数据来自美团经营宝</span>
        </p>
      </div>
    </>
  )
}
