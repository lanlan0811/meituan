import { useQuery } from '@tanstack/react-query'
import { api } from './api'
import type { DayOffset, RangeKey } from './types'

const DATA_STALE = 30_000
const DATA_REFETCH = 60_000

export const keys = {
  session: ['session'] as const,
  meta: ['meta'] as const,
  overview: (range: RangeKey) => ['overview', range] as const,
  stores: ['stores'] as const,
  schedule: (day: DayOffset) => ['schedule', day] as const,
  reviews: (status: 'pending' | 'replied', store?: string) => ['reviews', status, store ?? 'all'] as const,
  products: ['products'] as const,
  prices: ['prices'] as const,
}

export function useOverview(range: RangeKey) {
  return useQuery({ queryKey: keys.overview(range), queryFn: () => api.overview(range), staleTime: DATA_STALE, refetchInterval: DATA_REFETCH })
}

export function useStores() {
  return useQuery({ queryKey: keys.stores, queryFn: api.stores, staleTime: DATA_STALE, refetchInterval: DATA_REFETCH })
}

export function useSchedule(day: DayOffset) {
  return useQuery({ queryKey: keys.schedule(day), queryFn: () => api.schedule(day), staleTime: DATA_STALE, refetchInterval: DATA_REFETCH })
}

export function useReviews(status: 'pending' | 'replied', store?: string) {
  return useQuery({
    queryKey: keys.reviews(status, store),
    queryFn: () => api.reviews(status, store),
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
