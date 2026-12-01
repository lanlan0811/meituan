import { createContext, useCallback, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../data/api'
import type { MetaInfo, SessionInfo } from '../data/types'
import { ApiError } from '../data/client'

interface AuthValue {
  session: SessionInfo | undefined
  meta: MetaInfo | undefined
  loading: boolean
  /** 后端连不上时的错误（数据服务没启动） */
  offline: ApiError | null
  isMock: boolean
  dataSource: string
  refresh: () => void
}

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()

  const sessionQuery = useQuery({
    queryKey: ['session'],
    queryFn: api.session,
    refetchInterval: 30_000,
    retry: 1,
  })

  const metaQuery = useQuery({
    queryKey: ['meta'],
    queryFn: api.meta,
    refetchInterval: 30_000,
    retry: 1,
  })

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['session'] })
    void queryClient.invalidateQueries({ queryKey: ['meta'] })
  }, [queryClient])

  const offline =
    sessionQuery.error instanceof ApiError && sessionQuery.error.code === 'OFFLINE' ? sessionQuery.error : null

  const value = useMemo<AuthValue>(
    () => ({
      session: sessionQuery.data,
      meta: metaQuery.data,
      loading: sessionQuery.isLoading,
      offline,
      isMock: (metaQuery.data?.dataSource ?? 'mock') === 'mock',
      dataSource: metaQuery.data?.dataSource ?? 'mock',
      refresh,
    }),
    [sessionQuery.data, metaQuery.data, sessionQuery.isLoading, offline, refresh],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth 必须在 AuthProvider 内使用')
  return value
}
