import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import type { DayOffset, RangeKey } from './types'

const DATA_STALE = 30_000
const DATA_REFETCH = 60_000

export const keys = {
  session: ['session'] as const,
  meta: ['meta'] as const,
  overview: (range: RangeKey, storeId?: string) => ['overview', range, storeId ?? 'all'] as const,
  stores: ['stores'] as const,
  schedule: (day: DayOffset) => ['schedule', day] as const,
  reviews: (status: 'pending' | 'replied', storeId?: string) => ['reviews', status, storeId ?? 'all'] as const,
  products: ['products'] as const,
  prices: ['prices'] as const,
  writeCapabilities: ['write-capabilities'] as const,
  writes: (limit: number) => ['writes', limit] as const,
  settings: ['settings'] as const,
  diagnostics: ['diagnostics'] as const,
}

export function useOverview(range: RangeKey, storeId?: string) {
  return useQuery({ queryKey: keys.overview(range, storeId), queryFn: () => api.overview(range, storeId), staleTime: DATA_STALE, refetchInterval: DATA_REFETCH })
}

export function useStores() {
  return useQuery({ queryKey: keys.stores, queryFn: api.stores, staleTime: DATA_STALE, refetchInterval: DATA_REFETCH })
}

export function useSchedule(day: DayOffset) {
  return useQuery({ queryKey: keys.schedule(day), queryFn: () => api.schedule(day), staleTime: DATA_STALE, refetchInterval: DATA_REFETCH })
}

export function useReviews(status: 'pending' | 'replied', storeId?: string) {
  return useQuery({
    queryKey: keys.reviews(status, storeId),
    queryFn: () => api.reviews(status, storeId),
    staleTime: DATA_STALE,
    refetchInterval: DATA_REFETCH,
  })
}

export function useProducts() {
  return useQuery({ queryKey: keys.products, queryFn: api.products, staleTime: DATA_STALE, refetchInterval: DATA_REFETCH })
}

export function usePrices() {
  return useQuery({ queryKey: keys.prices, queryFn: api.prices, staleTime: DATA_STALE, refetchInterval: DATA_REFETCH })
}

export function useMeta() {
  return useQuery({ queryKey: keys.meta, queryFn: api.meta, refetchInterval: 30_000 })
}

/* ---------------- 写模式 ---------------- */

/** 写能力清单：mock 全可用、真实通道未录制时禁用并给原因 */
export function useWriteCapabilities() {
  return useQuery({
    queryKey: keys.writeCapabilities,
    queryFn: api.writeCapabilities,
    staleTime: DATA_STALE,
    refetchInterval: DATA_REFETCH,
  })
}

/** 操作记录（审计）：撤销后由失效逻辑统一刷新 */
export function useMutations(limit = 100) {
  return useQuery({
    queryKey: keys.writes(limit),
    queryFn: () => api.writes({ limit }),
    staleTime: 5_000,
    refetchInterval: DATA_REFETCH,
  })
}

/** 本地设置：营业设置 / 提醒 / 模板 / 草稿 */
export function useSettings() {
  return useQuery({ queryKey: keys.settings, queryFn: api.settings, staleTime: DATA_STALE })
}

/** 诊断信息（交付后排障用）：按需打开，不做轮询 */
export function useDiagnostics(enabled = true) {
  return useQuery({
    queryKey: keys.diagnostics,
    queryFn: api.diagnostics,
    enabled,
    staleTime: 0,
    retry: false,
  })
}
