import { useCallback, useEffect, useState } from 'react'
import { NavLink, Navigate, Link, Route, Routes, useLocation } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { DiagnosticsDialog } from './components/DiagnosticsDialog'
import { Toast } from './components/Toast'
import { SourceBadge } from './components/SourceBadge'
import { StoreScopeSelect } from './components/StoreScopeSelect'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import { StoreScopeProvider, useScopedStore } from './store/StoreScopeStore'
import { ToastProvider, useToast } from './store/ToastStore'
import { api } from './data/api'
import { ApiError } from './data/client'
import { useMutations, useReviews } from './data/hooks'
import { ActivityPage } from './pages/ActivityPage'
import { LoginPage } from './pages/LoginPage'
import { OverviewPage } from './pages/OverviewPage'
import { ProductsPage } from './pages/ProductsPage'
import { ReviewsPage } from './pages/ReviewsPage'
import { StoresPage } from './pages/StoresPage'

const NAV = [
  {
    key: 'overview',
    to: '/overview',
    label: '运营总览',
    icon: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  },
  {
    key: 'stores',
    to: '/stores',
    label: '门店管理',
    icon: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </>
    ),
  },
  {
    key: 'reviews',
    to: '/reviews',
    label: '评价管理',
    icon: <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z" />,
  },
  {
    key: 'products',
    to: '/products',
    label: '团购商品',
    icon: (
      <>
        <path d="M3 7l9-4 9 4v10l-9 4-9-4z" />
        <path d="M3 7l9 4 9-4M12 11v10" />
      </>
    ),
  },
  {
    key: 'activity',
    to: '/activity',
    label: '操作记录',
    icon: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3.5 2" />
      </>
    ),
  },
]

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

function BootScreen({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="boot">
      <span className="boot__logo">管理系统</span>
      <p className="boot__title">{title}</p>
      {hint ? <p className="boot__hint">{hint}</p> : null}
    </div>
  )
}

function ServiceDown({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="boot">
      <span className="boot__logo">管理系统</span>
      <p className="boot__title">数据服务未启动</p>
      <p className="boot__hint">{message}</p>
      <pre className="boot__code">pnpm api</pre>
      <button type="button" className="ts-btn ts-btn--primary" onClick={onRetry}>
        重新连接
      </button>
    </div>
  )
}

function Root() {
  const { session, meta, loading, offline, refresh } = useAuth()
  const queryClient = useQueryClient()
  const [showLogin, setShowLogin] = useState(false)

  // 打包后首次启动：窗口比后端先就绪，主进程在后端起来时会推 app:api-ready，自动重连一次
  useEffect(() => {
    if (!offline) return
    return window.desktop?.onApiReady?.(() => refresh())
  }, [offline, refresh])

  if (loading) return <BootScreen title="正在连接数据服务…" />
  if (offline) return <ServiceDown message={offline.message} onRetry={refresh} />

  const expired = session?.status === 'expired'
  if (!session?.loggedIn && !expired) return <LoginPage />

  return (
    <>
      <Shell
        expired={Boolean(expired)}
        onReauth={() => setShowLogin(true)}
        sourceLabel={meta?.dataSource === 'merchant-web' ? '美团经营宝' : '演示数据（mock）'}
      />
      {showLogin ? (
        <LoginPage
          variant="overlay"
          onDone={() => {
            setShowLogin(false)
            refresh()
            // 重新登录后把 5 页数据也刷一遍，避免停在旧快照
            void queryClient.invalidateQueries()
          }}
        />
      ) : null}
    </>
  )
}

interface ShellProps {
  expired: boolean
  onReauth: () => void
  sourceLabel: string
}

function Shell({ expired, onReauth, sourceLabel }: ShellProps) {
  const { pathname } = useLocation()
  const pageKey = pathname.split('/')[1] || 'overview'
  const { toast, action, showToast } = useToast()
  const { meta } = useAuth()
  const scope = useScopedStore()
  const reviews = useReviews('pending', scope.activeId)
  const mutations = useMutations(100)
  const queryClient = useQueryClient()
  const [syncing, setSyncing] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false)

  const counts: Record<string, number> = {
    stores: scope.store ? 1 : scope.stores.length,
    reviews: reviews.data?.items.length ?? 0,
    activity: mutations.data?.undoableCount ?? 0,
  }

  const lastSync = meta?.lastSync
    ? Object.values(meta.lastSync).sort().at(-1)
    : undefined
  const lastSyncLabel = lastSync
    ? new Date(lastSync).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    : '—'
  // 登录失效有专门的横幅；「采集器未实现 / 尚未接入」属于开发期信息，不往告警条上堆
  const syncWarnings = (meta?.warnings ?? []).filter(
    (item) =>
      !item.includes('登录已失效') &&
      !item.includes('采集器未实现') &&
      !item.includes('尚未接入'),
  )

  const runSync = useCallback(async () => {
    if (syncing) return
    if (expired) {
      // 失效时按钮不该装死：明确告诉用户下一步做什么
      showToast('经营宝登录已失效，请先点左下角「重新登录」')
      return
    }
    setSyncing(true)
    try {
      const started = await api.sync()
      let current = started
      for (let i = 0; i < 60 && current.status === 'running'; i += 1) {
        await sleep(500)
        current = await api.syncRun(current.runId)
      }
      if (current.status === 'failed') {
        const errors = current.modules.filter((item) => item.error)
        // 采集器未实现属于开发期信息，不该盖住真正的失败原因
        const real = errors.find((item) => !String(item.error).includes('采集器未实现'))
        showToast(real?.error ?? errors[0]?.error ?? '同步失败，请查看同步记录')
      } else {
        const warnings = current.modules.flatMap((item) => item.warnings ?? [])
        showToast(warnings[0] ?? '已同步最新数据')
      }
      await queryClient.invalidateQueries()
    } catch (error) {
      if (error instanceof ApiError && (error.code === 'NEEDS_REAUTH' || error.code === 'NOT_LOGGED_IN')) {
        showToast('经营宝登录已失效，请点左下角「重新登录」')
        queryClient.invalidateQueries({ queryKey: ['session'] })
      } else {
        showToast(error instanceof ApiError ? error.message : '同步失败')
      }
    } finally {
      setSyncing(false)
    }
  }, [expired, queryClient, showToast, syncing])

  return (
    <>
      <div className="ms-app">
        <aside className="ms-side">
          <div className="ms-brand">
            <span className="ms-brand__name">管理系统</span>
            <span className="ms-brand__meta">美团 · 经营宝 · {scope.stores.length} 店</span>
          </div>

          <StoreScopeSelect items={scope.stores} loading={scope.loading} />

          <nav className="ms-nav" aria-label="主导航">
            {NAV.map((item) => (
              <NavLink
                key={item.key}
                to={item.to}
                className={({ isActive }) =>
                  isActive ? 'ms-nav__item ms-nav__item--active' : 'ms-nav__item'
                }
              >
                <svg
                  className="ts-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  {item.icon}
                </svg>
                <span>{item.label}</span>
                {counts[item.key] ? (
                  <span
                    className={
                      item.key === 'reviews'
                        ? 'ms-nav__count ms-nav__count--alert'
                        : item.key === 'activity'
                          ? 'ms-nav__count ms-nav__count--undo'
                          : 'ms-nav__count'
                    }
                  >
                    {counts[item.key]}
                  </span>
                ) : null}
              </NavLink>
            ))}
          </nav>

          <div className="ms-side__foot">
            <span className="ms-sync">
              <span className={expired ? 'ms-dot ms-dot--off' : 'ms-dot'} />
              {sourceLabel} · 同步 {lastSyncLabel}
            </span>
            <SourceBadge dataSource={meta?.dataSource ?? 'mock'} />
            <span className="ms-side__hint">
              {expired ? '登录已失效，数据停在最后一次同步' : `账号 ${meta?.session.account?.name ?? '—'} · 登录态已常驻`}
            </span>
            <div className="ms-side__actions">
              <button
                type="button"
                className="ts-btn ts-btn--sm ts-btn--secondary"
                onClick={() => void runSync()}
                disabled={syncing}
              >
                {syncing ? '同步中…' : '立即同步'}
              </button>
              <button
                type="button"
                className="ts-btn ts-btn--sm ts-btn--ghost"
                onClick={() => setDiagnosticsOpen(true)}
              >
                诊断
              </button>
              <button
                type="button"
                className="ts-btn ts-btn--sm ts-btn--ghost"
                onClick={() => {
                  if (loggingOut) return
                  setLoggingOut(true)
                  void api
                    .logout()
                    .catch((error) => {
                      showToast(error instanceof Error ? error.message : '退出登录失败，正在重试')
                    })
                    .finally(() => window.location.reload())
                }}
                disabled={loggingOut}
              >
                {loggingOut ? '退出中…' : '退出登录'}
              </button>
            </div>
          </div>
        </aside>

        <main className={`ms-main ms-page ms-page--${pageKey}`}>
          {expired ? (
            <div className="ms-reauth">
              <span>经营宝登录已失效，当前显示最后一次同步的数据。</span>
              <button type="button" className="ts-btn ts-btn--sm ts-btn--primary" onClick={onReauth}>
                重新登录
              </button>
            </div>
          ) : null}

          {!expired && syncWarnings.length > 0 ? (
            <div className="ms-warnbar">
              <span>
                {syncWarnings[0]}
                {syncWarnings.length > 1 ? `（另有 ${syncWarnings.length - 1} 条）` : ''}
              </span>
              <Link className="ms-link" to="/stores">
                同步记录
              </Link>
            </div>
          ) : null}

          <Routes>
            <Route path="/" element={<Navigate to="/overview" replace />} />
            <Route path="/overview" element={<OverviewPage />} />
            <Route path="/stores" element={<StoresPage />} />
            <Route path="/reviews" element={<ReviewsPage />} />
            <Route path="/products" element={<ProductsPage />} />
            <Route path="/activity" element={<ActivityPage />} />
            <Route path="*" element={<Navigate to="/overview" replace />} />
          </Routes>
        </main>

        <Toast message={toast} action={action} />
        <DiagnosticsDialog open={diagnosticsOpen} onClose={() => setDiagnosticsOpen(false)} />
      </div>
    </>
  )
}

export function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <StoreScopeProvider>
          <Root />
        </StoreScopeProvider>
      </ToastProvider>
    </AuthProvider>
  )
}
