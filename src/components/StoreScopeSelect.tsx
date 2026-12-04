import type { StoreRow } from '../data/types'
import { useStoreScope } from '../store/StoreScopeStore'
import { Select } from './Select'

interface StoreScopeSelectProps {
  items: StoreRow[]
  loading?: boolean
}

/**
 * 侧栏「当前店铺」选择器：全部门店 + 账号下门店。
 * 用设计系统下拉而不是原生 <select>：原生弹出层由系统绘制，样式无法跟界面统一。
 */
export function StoreScopeSelect({ items, loading = false }: StoreScopeSelectProps) {
  const { selectedId, setSelectedId } = useStoreScope()
  const empty = !loading && items.length === 0
  const valid = selectedId && items.some((item) => item.id === selectedId) ? selectedId : ''
  const options = items.length
    ? [
        { value: '', label: '全部门店' },
        ...items.map((store) => ({ value: store.id, label: store.name })),
      ]
    : []

  return (
    <div className="ms-scope">
      <label className="ms-scope__label" htmlFor="store-scope">
        当前店铺
      </label>
      <Select
        id="store-scope"
        className="ms-scope__select"
        ariaLabel="店铺筛选"
        value={valid}
        options={options}
        placeholder={loading ? '加载门店…' : empty ? '暂无门店' : '全部门店'}
        disabled={loading || empty}
        menuMinWidth={240}
        onChange={(value) => setSelectedId(value || null)}
      />
    </div>
  )
}
