import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useStores } from '../data/hooks'

const STORAGE_KEY = 'dental-ops.store-scope'

interface StoreScopeValue {
  selectedId: string | null
  setSelectedId: (id: string | null) => void
}

const StoreScopeContext = createContext<StoreScopeValue | null>(null)

function readStoredId(): string | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY)
    return value && value.trim() ? value : null
  } catch {
    // 隐私模式/存储被禁用时退回「全部门店」
    return null
  }
}

/** 全局店铺筛选：选择结果跨页面、刷新保留；存 localStorage，不改路由 */
export function StoreScopeProvider({ children }: { children: ReactNode }) {
  const [selectedId, setSelectedIdState] = useState<string | null>(readStoredId)

  const setSelectedId = useCallback((id: string | null) => {
    setSelectedIdState(id)
    try {
      if (id) window.localStorage.setItem(STORAGE_KEY, id)
      else window.localStorage.removeItem(STORAGE_KEY)
    } catch {
      // 写不进去就只保留内存状态，不影响本次使用
    }
  }, [])

  const value = useMemo(() => ({ selectedId, setSelectedId }), [selectedId, setSelectedId])
  return <StoreScopeContext.Provider value={value}>{children}</StoreScopeContext.Provider>
}

export function useStoreScope(): StoreScopeValue {
  const value = useContext(StoreScopeContext)
  if (!value) throw new Error('useStoreScope 必须在 StoreScopeProvider 内使用')
  return value
}

/**
 * 结合门店列表后的筛选视图：
 * - `store` 为 undefined 表示「全部门店」；
 * - 列表加载完发现保存的 id 已不存在（门店下线/改名）时自动回退，避免反复请求 400。
 */
export function useScopedStore() {
  const { selectedId, setSelectedId } = useStoreScope()
  const query = useStores()
  const stores = query.data?.items ?? []
  const store = selectedId ? stores.find((item) => item.id === selectedId) : undefined
  const activeId = store?.id

  useEffect(() => {
    if (selectedId && query.data && !store) setSelectedId(null)
  }, [selectedId, query.data, store, setSelectedId])

  return {
    selectedId,
    setSelectedId,
    store,
    activeId,
    stores,
    loading: query.isLoading,
  }
}
