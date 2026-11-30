import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { API_BASE_URL } from '../data/api'
import { DAY_META, PENDING_TODAY, PRICE_ROWS, REVIEWS_PENDING, REVIEWS_REPLIED, STORES } from '../data/mock'
import type { PendingAppointment, PriceRow, ReviewItem, StoreRow } from '../data/types'

interface AppValue {
  stores: StoreRow[]
  accepting: Record<string, boolean>
  toggleAccepting: (storeId: string) => void
  reviewsPending: ReviewItem[]
  reviewsReplied: ReviewItem[]
  replyReview: (id: string, text: string) => void
  pendingAppointments: PendingAppointment[]
  pendingTotal: number
  confirmAppointment: (id: string) => void
  priceRows: PriceRow[]
  alignPrices: () => void
  toast: string | null
  showToast: (message: string) => void
  apiBaseUrl: string
}

const AppContext = createContext<AppValue | null>(null)

export function AppProvider({ children }: { children: ReactNode }) {
  const [accepting, setAccepting] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(STORES.map((store) => [store.id, store.accepting])),
  )
  const [reviewsPending, setReviewsPending] = useState<ReviewItem[]>(REVIEWS_PENDING)
  const [reviewsReplied, setReviewsReplied] = useState<ReviewItem[]>(REVIEWS_REPLIED)
  const [pendingAppointments, setPendingAppointments] = useState<PendingAppointment[]>(PENDING_TODAY)
  const [pendingTotal, setPendingTotal] = useState(DAY_META['0'].pending)
  const [priceRows, setPriceRows] = useState<PriceRow[]>(PRICE_ROWS)
  const [toast, setToast] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)

  const showToast = useCallback((message: string) => {
    setToast(message)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(null), 2600)
  }, [])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const toggleAccepting = useCallback(
    (storeId: string) => {
      const store = STORES.find((item) => item.id === storeId)
      const next = !accepting[storeId]
      setAccepting((prev) => ({ ...prev, [storeId]: next }))
      showToast(`${store?.name ?? '门店'}已${next ? '开启' : '关闭'}接单`)
    },
    [accepting, showToast],
  )

  const replyReview = useCallback(
    (id: string, text: string) => {
      const target = reviewsPending.find((item) => item.id === id)
      if (!target) return
      setReviewsPending((prev) => prev.filter((item) => item.id !== id))
      setReviewsReplied((prev) => [
        { ...target, reply: { who: '商家回复 · 刚刚', text } },
        ...prev,
      ])
      showToast('回复已发布（本地演示，未提交美团）')
    },
    [reviewsPending, showToast],
  )

  const confirmAppointment = useCallback(
    (id: string) => {
      const target = pendingAppointments.find((item) => item.id === id)
      setPendingAppointments((prev) => prev.filter((item) => item.id !== id))
      setPendingTotal((prev) => Math.max(0, prev - 1))
      if (target) showToast(`已确认 ${target.time} ${target.store} 的预约`)
    },
    [pendingAppointments, showToast],
  )

  const alignPrices = useCallback(() => {
    let changed = 0
    for (const row of priceRows) {
      for (const price of row.stores) {
        if (price !== null && price !== row.basePrice) changed += 1
      }
    }
    setPriceRows((prev) =>
      prev.map((row) => ({
        ...row,
        stores: row.stores.map((price) => (price === null ? null : row.basePrice)),
      })),
    )
    showToast(`${changed} 处价格已对齐为基准价（本地演示，未提交美团）`)
  }, [priceRows, showToast])

  const value = useMemo<AppValue>(
    () => ({
      stores: STORES,
      accepting,
      toggleAccepting,
      reviewsPending,
      reviewsReplied,
      replyReview,
      pendingAppointments,
      pendingTotal,
      confirmAppointment,
      priceRows,
      alignPrices,
      toast,
      showToast,
      apiBaseUrl: API_BASE_URL,
    }),
    [
      accepting,
      toggleAccepting,
      reviewsPending,
      reviewsReplied,
      replyReview,
      pendingAppointments,
      pendingTotal,
      confirmAppointment,
      priceRows,
      alignPrices,
      toast,
      showToast,
    ],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp() {
  const value = useContext(AppContext)
  if (!value) throw new Error('useApp 必须在 AppProvider 内使用')
  return value
}
