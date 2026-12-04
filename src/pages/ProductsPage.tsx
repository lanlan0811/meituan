import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { DataStamp, PageError, PageSkeleton } from '../components/AsyncState'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Drawer } from '../components/Drawer'
import { Modal } from '../components/Modal'
import { Tabs } from '../components/Tabs'
import { runSyncFlow } from '../data/api'
import { ApiError } from '../data/client'
import { usePrices, useProducts, useSettings, useStores, useWriteCapabilities } from '../data/hooks'
import { useWriteAction } from '../data/writes'
import { formatPrice } from '../data/mock'
import type { PriceRow, ProductItem } from '../data/types'
import { useScopedStore } from '../store/StoreScopeStore'
import { useToast } from '../store/ToastStore'

type TabKey = 'list' | 'matrix'

/** 库存预警的拆分说明（门店维度，演示数据） */
const STOCK_BREAKDOWN: Record<string, string> = {
  p3: '罗湖 4 份 · 福田 3 份 · 南山 2 份',
  p6: '南山 4 份 · 宝安 2 份 · 其余门店未上架',
}

interface ProductForm {
  id?: string
  name: string
  description: string
  price: string
  stock: string
  storeIds: string[]
}

const EMPTY_FORM: ProductForm = { name: '', description: '', price: '', stock: '', storeIds: [] }

interface PriceEdit {
  rowId: string
  name: string
  store: string
  storeIndex: number
  price: string
  off: boolean
}

export function ProductsPage() {
  const { showToast } = useToast()
  const queryClient = useQueryClient()
  const write = useWriteAction()

  const [tab, setTab] = useState<TabKey>('list')
  const [syncing, setSyncing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM)
  const [priceEdit, setPriceEdit] = useState<PriceEdit | null>(null)
  const [alignConfirm, setAlignConfirm] = useState(false)

  const scope = useScopedStore()
  const productsQuery = useProducts()
  const pricesQuery = usePrices()
  const storesQuery = useStores()
  const settingsQuery = useSettings()
  const capabilitiesQuery = useWriteCapabilities()

  if (productsQuery.isLoading || pricesQuery.isLoading || scope.loading || capabilitiesQuery.isLoading) {
    return <PageSkeleton rows={6} />
  }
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

  const storeCount = scope.stores.length
  // 价格矩阵的列顺序与 prices.stores 一致；按店筛选时只看选中列
  const scopedIndex = scope.store ? prices.stores.indexOf(scope.store.name) : -1
  const scopedOnSale =
    scopedIndex >= 0 ? priceRows.filter((row) => row.stores[scopedIndex] !== null).length : 0
  const diffs =
    scopedIndex >= 0
      ? priceRows.filter((row) => {
          const price = row.stores[scopedIndex]
          return price !== null && price !== row.basePrice
        }).length
      : prices.diffs
  const gap =
    scopedIndex >= 0
      ? priceRows.reduce((max, row) => {
          const price = row.stores[scopedIndex]
          return price === null ? max : Math.max(max, Math.abs(price - row.basePrice))
        }, 0)
      : prices.maxGap

  const dataSource = capabilitiesQuery.data?.dataSource ?? 'mock'
  const irreversible = dataSource === 'merchant-web'
  const capabilityOf = (id: string) => capabilitiesQuery.data?.items.find((item) => item.id === id)
  const disabled = (id: string) => Boolean(capabilitiesQuery.data && !capabilityOf(id)?.enabled)
  const reasonOf = (id: string) => capabilityOf(id)?.disabledReason
  const followBasePrice = settingsQuery.data?.stores.followBasePrice === true

  // 上架建议：价格矩阵里还没上架的「套餐 × 门店」组合
  const suggestions = priceRows
    .flatMap((row) =>
      row.stores.map((price, index) => ({ row, store: prices.stores[index]!, index, price })).filter((item) => item.price === null),
    )
    .slice(0, 3)

  const reloadAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['products'] }),
      queryClient.invalidateQueries({ queryKey: ['prices'] }),
      queryClient.invalidateQueries({ queryKey: ['stores'] }),
    ])
  }

  const syncNow = async () => {
    if (syncing) return
    setSyncing(true)
    try {
      const run = await runSyncFlow()
      const failure = run.modules.find((item) => item.error)?.error
      showToast(run.status === 'failed' ? failure ?? '同步失败' : `已同步 ${run.modules.length} 个模块`)
      await productsQuery.refetch()
    } catch (error) {
      showToast(error instanceof ApiError ? error.message : '同步失败')
    } finally {
      setSyncing(false)
    }
  }

  const openCreate = () => {
    setForm({ ...EMPTY_FORM, storeIds: prices.stores.length ? [] : [] })
    setFormOpen(true)
  }

  const openEdit = (product: ProductItem) => {
    setForm({
      id: product.id,
      name: product.name,
      description: product.meta,
      price: String(product.price),
      stock: product.stock === null ? '' : String(product.stock),
      storeIds: [],
    })
    setFormOpen(true)
  }

  const submitProduct = async () => {
    if (busy) return
    const price = Number(form.price)
    if (!form.name.trim()) {
      showToast('请填写套餐名称')
      return
    }
    if (!Number.isFinite(price) || price < 0) {
      showToast('售价需要是 0 以上的数字')
      return
    }
    const stock = form.stock.trim() === '' ? null : Number(form.stock)
    if (stock !== null && (!Number.isInteger(stock) || stock < 0)) {
      showToast('库存需要是 0 以上的整数，留空表示不限')
      return
    }

    setBusy(true)
    const response = form.id
      ? await write('product.update', {
          productId: form.id,
          name: form.name.trim(),
          description: form.description.trim(),
          price,
          stock,
        })
      : await write('product.create', {
          name: form.name.trim(),
          description: form.description.trim(),
          price,
          stock,
          storeIds: form.storeIds,
        })
    setBusy(false)
    if (response) {
      setFormOpen(false)
      await reloadAll()
    }
  }

  const restock = async (product: ProductItem) => {
    if (busy) return
    setBusy(true)
    await write(
      'product.update',
      { productId: product.id, stock: (product.stock ?? 0) + 100 },
      { success: `「${product.name}」已补货 100 份` },
    )
    setBusy(false)
    await reloadAll()
  }

  const openPrice = (row: PriceRow, index: number) => {
    const price = row.stores[index]
    setPriceEdit({
      rowId: row.id,
      name: row.name,
      store: prices.stores[index]!,
      storeIndex: index,
      price: price === null ? '' : String(price),
      off: price === null,
    })
  }

  const submitPrice = async () => {
    if (!priceEdit || busy) return
    const value = priceEdit.off ? null : Number(priceEdit.price)
    if (!priceEdit.off && (!Number.isFinite(value) || (value as number) < 0)) {
      showToast('价格需要是 0 以上的数字')
      return
    }
    setBusy(true)
    const response = await write('price.update', {
      rowId: priceEdit.rowId,
      store: priceEdit.store,
      price: value,
    })
    setBusy(false)
    if (response) {
      setPriceEdit(null)
      await reloadAll()
    }
  }

  const alignStore = scope.store && scopedIndex > 0 ? scope.store.name : undefined
  const alignDisabled =
    disabled('price.align') || (scope.store !== undefined && scopedIndex === 0) || diffs === 0

  const submitAlign = async () => {
    if (busy) return
    setBusy(true)
    const response = await write('price.align', alignStore ? { store: alignStore } : {})
    setBusy(false)
    setAlignConfirm(false)
    if (response) await reloadAll()
  }

  const listOn = async (row: PriceRow, storeName: string) => {
    if (busy) return
    setBusy(true)
    await write('price.update', { rowId: row.id, store: storeName, price: row.basePrice })
    setBusy(false)
    await reloadAll()
  }

  return (
    <>
      <div className="ms-top">
        <div>
          <h1 className="ms-title">团购商品</h1>
          <p className="ms-sub">
            {scope.store ? `${scope.store.name} · ` : ''}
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
            onClick={openCreate}
            disabled={disabled('product.create')}
            title={disabled('product.create') ? reasonOf('product.create') : undefined}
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
            <span className="ms-stat__value">{scope.store && scopedIndex >= 0 ? scopedOnSale : storeCount}</span>
            <span className="ms-stat__label">
              {scope.store ? (scopedIndex >= 0 ? '本店上架' : '门店覆盖') : '门店覆盖'}
            </span>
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
                        {scope.store ? ' · 套餐为账号级配置，单店售价见价格矩阵' : ''}
                        <DataStamp updatedAt={productsQuery.data.updatedAt} />
                      </p>
                    </div>
                    <span className="ts-badge">
                      {scope.store ? '库存为全部门店汇总' : '库存为门店可核销余量'}
                    </span>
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
                                  onClick={() => openEdit(product)}
                                  disabled={disabled('product.update')}
                                  title={disabled('product.update') ? reasonOf('product.update') : undefined}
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
                        {lowStock.length === 0 ? (
                          <p className="ms-empty">没有库存预警，全部套餐余量充足</p>
                        ) : (
                          lowStock.map((product) => (
                            <div className="ms-warn-item" key={product.id}>
                              <div className="ms-warn-item__main">
                                <span className="ms-warn-item__name">{product.name}</span>
                                <span className="ms-warn-item__meta">
                                  {STOCK_BREAKDOWN[product.id] ?? '按门店统计'}
                                </span>
                              </div>
                              <span className="ms-warn-item__num">剩 {product.stock} 份</span>
                              <button
                                type="button"
                                className="ts-btn ts-btn--sm ts-btn--secondary"
                                onClick={() => void restock(product)}
                                disabled={busy || disabled('product.update')}
                              >
                                补货
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </section>

                  <section className="ms-card">
                    <div className="ms-card__head">
                      <div>
                        <h2 className="ms-card__title">上架建议</h2>
                        <p className="ms-card__meta">按门店核销价 · 缺失组合</p>
                      </div>
                    </div>
                    <div className="ms-card__body">
                      <div className="ms-warn-list">
                        {suggestions.length === 0 ? (
                          <p className="ms-empty">全部门店都已上架现有套餐</p>
                        ) : (
                          suggestions.map((item) => (
                            <div className="ms-warn-item" key={`${item.row.id}-${item.store}`}>
                              <div className="ms-warn-item__main">
                                <span className="ms-warn-item__name">{item.row.name}</span>
                                <span className="ms-warn-item__meta">
                                  {item.store} 未上架 · 可上架价 {formatPrice(item.row.basePrice)}
                                </span>
                              </div>
                              <button
                                type="button"
                                className="ts-btn ts-btn--sm ts-btn--secondary"
                                onClick={() => void listOn(item.row, item.store)}
                                disabled={busy || disabled('price.update')}
                                title={disabled('price.update') ? reasonOf('price.update') : undefined}
                              >
                                上架
                              </button>
                            </div>
                          ))
                        )}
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
                    {scope.store && scopedIndex === 0 ? (
                      <>
                        <strong>{scope.store.name}</strong> 为基准店，其他门店价格与它比对。
                      </>
                    ) : scope.store && scopedIndex > 0 ? (
                      <>
                        <strong>{diffs} 处</strong> 价格与南山旗舰店不一致，最高相差{' '}
                        <strong>{formatPrice(gap)}</strong>
                      </>
                    ) : scope.store ? (
                      '该门店暂无单店价格数据'
                    ) : (
                      <>
                        <strong>{diffs} 处</strong> 价格与南山旗舰店不一致，最高相差{' '}
                        <strong>{formatPrice(gap)}</strong>
                      </>
                    )}
                    {followBasePrice ? (
                      <span className="ms-align__note">口径：已开启跟随基准价，对齐按南山旗舰店执行</span>
                    ) : (
                      <span className="ms-align__note">口径：对齐只改团购页售价，不改门店线下价目表</span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="ts-btn ts-btn--sm ts-btn--primary"
                    onClick={() => setAlignConfirm(true)}
                    disabled={alignDisabled}
                    title={disabled('price.align') ? reasonOf('price.align') : undefined}
                  >
                    {scope.store && scopedIndex > 0 ? `对齐${scope.store.name}这一列` : '以基准店对齐'}
                  </button>
                </div>
                <div className="ms-card__body ms-scroll" style={{ padding: '0 0 var(--ts-space-4)' }}>
                  <table className="ms-matrix">
                    <caption className="ms-sr">
                      {priceRows.length} 个套餐在 {prices.stores.length} 家门店的在售价格，标记与南山旗舰店基准价的差异
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">套餐 / 基准价</th>
                        {prices.stores.map((store, index) => {
                          const classes = [
                            index === 0 ? 'is-base' : '',
                            index === scopedIndex ? 'is-scoped' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')
                          return (
                            <th scope="col" className={classes || undefined} key={store}>
                              {store}
                              <span>
                                {index === 0 ? '基准' : prices.storeNos[index]}
                                {index === scopedIndex ? ' · 当前' : ''}
                              </span>
                            </th>
                          )
                        })}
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
                            <td
                              key={`${row.id}-${prices.stores[index]}`}
                              className={index === scopedIndex ? 'is-scoped' : undefined}
                            >
                              <button
                                type="button"
                                className={
                                  price === null
                                    ? 'ms-price-btn ms-price-btn--off'
                                    : price === row.basePrice
                                      ? 'ms-price-btn'
                                      : 'ms-price-btn ms-price-btn--diff'
                                }
                                onClick={() => openPrice(row, index)}
                                disabled={busy || disabled('price.update')}
                                title={disabled('price.update') ? reasonOf('price.update') : `改 ${prices.stores[index]} 的价格`}
                                aria-label={`${row.name} · ${prices.stores[index]} 改价`}
                              >
                                {price === null ? '未上架' : formatPrice(price)}
                              </button>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="ms-note" style={{ padding: '0 var(--ts-space-5)' }}>
                    橙色为与基准店不一致的价格，点单元格可以直接改价或下架。
                    {scope.store && scopedIndex >= 0 ? `当前列为 ${scope.store.name}。` : ''}
                  </p>
                </div>
              </section>
            </section>
          )}
        </div>

        <p className="ms-foot">
          <span>
            {irreversible
              ? '真实通道：改价会直接提交到美团，提交后不可撤销，请确认后再操作。'
              : '模拟通道：改价只改本机快照，可在操作记录里撤销。'}
          </span>
          <span>数据来自美团经营宝</span>
        </p>
      </div>

      <Drawer
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={form.id ? '编辑套餐' : '新建套餐'}
        footer={
          <>
            <button type="button" className="ts-btn ts-btn--secondary" onClick={() => setFormOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="ts-btn ts-btn--primary"
              onClick={() => void submitProduct()}
              disabled={busy}
            >
              {busy ? '提交中…' : form.id ? '保存修改' : '创建套餐'}
            </button>
          </>
        }
      >
        <div className="ms-form">
          <label className="ts-field">
            <span className="ts-field__label">套餐名称</span>
            <input
              className="ts-input"
              value={form.name}
              maxLength={60}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="例如：单人超声波洁牙"
            />
          </label>
          <label className="ts-field">
            <span className="ts-field__label">描述</span>
            <input
              className="ts-input"
              value={form.description}
              maxLength={120}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              placeholder="例如：洁牙 · 含抛光 · 30 分钟"
            />
          </label>
          <label className="ts-field">
            <span className="ts-field__label">售价（元）</span>
            <input
              className="ts-input"
              type="number"
              min={0}
              value={form.price}
              onChange={(event) => setForm({ ...form, price: event.target.value })}
            />
          </label>
          <label className="ts-field">
            <span className="ts-field__label">库存（留空 = 不限）</span>
            <input
              className="ts-input"
              type="number"
              min={0}
              value={form.stock}
              onChange={(event) => setForm({ ...form, stock: event.target.value })}
            />
          </label>
          {form.id ? null : (
            <div className="ms-field">
              <span className="ts-field__label">可上架门店</span>
              <div className="ms-check-list">
                {(storesQuery.data?.items ?? []).map((store) => (
                  <label className="ts-check" key={store.id}>
                    <input
                      type="checkbox"
                      checked={form.storeIds.includes(store.id)}
                      onChange={() =>
                        setForm((previous) => ({
                          ...previous,
                          storeIds: previous.storeIds.includes(store.id)
                            ? previous.storeIds.filter((id) => id !== store.id)
                            : [...previous.storeIds, store.id],
                        }))
                      }
                    />
                    <span className="ts-check__box" />
                    <span className="ts-check__label">{store.name}</span>
                  </label>
                ))}
              </div>
              <span className="ts-field__hint">不勾选 = 上架全部门店；创建后可在价格矩阵里逐店调整</span>
            </div>
          )}
        </div>
      </Drawer>

      <Modal
        open={priceEdit !== null}
        onClose={() => setPriceEdit(null)}
        title="改价"
        footer={
          <>
            <button type="button" className="ts-btn ts-btn--secondary" onClick={() => setPriceEdit(null)}>
              取消
            </button>
            <button
              type="button"
              className="ts-btn ts-btn--primary"
              onClick={() => void submitPrice()}
              disabled={busy}
            >
              {busy ? '提交中…' : '保存价格'}
            </button>
          </>
        }
      >
        {priceEdit ? (
          <div className="ms-form">
            <p className="ms-confirm__desc">
              {priceEdit.name} · {priceEdit.store}
              {priceEdit.storeIndex === 0 ? '（基准店）' : ''}
            </p>
            <label className="ts-field">
              <span className="ts-field__label">价格（元）</span>
              <input
                className="ts-input"
                type="number"
                min={0}
                value={priceEdit.price}
                disabled={priceEdit.off}
                onChange={(event) => setPriceEdit({ ...priceEdit, price: event.target.value })}
              />
            </label>
            <label className="ts-check">
              <input
                type="checkbox"
                checked={priceEdit.off}
                disabled={priceEdit.storeIndex === 0}
                onChange={(event) => setPriceEdit({ ...priceEdit, off: event.target.checked })}
              />
              <span className="ts-check__box" />
              <span className="ts-check__label">
                设为未上架{priceEdit.storeIndex === 0 ? '（基准店不能下架）' : ''}
              </span>
            </label>
            <span className="ts-field__hint">
              {irreversible ? '真实通道：提交后不可撤销。' : '模拟通道：提交后可在操作记录里撤销。'}
            </span>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={alignConfirm}
        title={alignStore ? `把${alignStore}的价格对齐到基准店？` : '把全部门店价格对齐到基准店？'}
        irreversible={irreversible}
        busy={busy}
        confirmLabel="确认对齐"
        description={
          alignStore
            ? `只对齐「${alignStore}」这一列的差异价，未上架的套餐不动。`
            : '所有与基准店不一致的价格会改成基准价，未上架的套餐不动。'
        }
        onClose={() => setAlignConfirm(false)}
        onConfirm={() => void submitAlign()}
      />
    </>
  )
}
