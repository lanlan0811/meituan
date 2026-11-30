import type { ReactNode } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { Toast } from './components/Toast'
import { OverviewPage } from './pages/OverviewPage'
import { ProductsPage } from './pages/ProductsPage'
import { ReviewsPage } from './pages/ReviewsPage'
import { SchedulePage } from './pages/SchedulePage'
import { StoresPage } from './pages/StoresPage'
import { AppProvider, useApp } from './store/AppStore'

interface NavItem {
  key: string
  to: string
  label: string
  icon: ReactNode
}

const NAV: NavItem[] = [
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
    key: 'schedule',
    to: '/schedule',
    label: '预约排期',
    icon: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M3 10h18M8 3v4M16 3v4" />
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
]

function Shell() {
  const { stores, reviewsPending, pendingTotal, toast } = useApp()
  const { pathname } = useLocation()
  const pageKey = pathname.split('/')[1] || 'overview'

  const count = (key: string) => {
    if (key === 'stores') return <span className="ms-nav__count">{stores.length}</span>
    if (key === 'schedule' && pendingTotal > 0) {
      return <span className="ms-nav__count ms-nav__count--alert">{pendingTotal}</span>
    }
    if (key === 'reviews' && reviewsPending.length > 0) {
      return <span className="ms-nav__count ms-nav__count--alert">{reviewsPending.length}</span>
    }
    return null
  }

  return (
    <div className="ms-app">
      <aside className="ms-side">
        <div className="ms-brand">
          <span className="ms-brand__name">管理系统</span>
          <span className="ms-brand__meta">美团 · 口腔 · 5 店</span>
        </div>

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
              {count(item.key)}
            </NavLink>
          ))}
        </nav>

        <div className="ms-side__foot">
          <span className="ms-sync">
            <span className="ms-dot" />
            5 家门店已同步 · 17:30
          </span>
          <span>演示数据，未连接美团开放平台</span>
        </div>
      </aside>

      <main className={`ms-main ms-page ms-page--${pageKey}`}>
        <Routes>
          <Route path="/" element={<Navigate to="/overview" replace />} />
          <Route path="/overview" element={<OverviewPage />} />
          <Route path="/stores" element={<StoresPage />} />
          <Route path="/schedule" element={<SchedulePage />} />
          <Route path="/reviews" element={<ReviewsPage />} />
          <Route path="/products" element={<ProductsPage />} />
          <Route path="*" element={<Navigate to="/overview" replace />} />
        </Routes>
      </main>

      <Toast message={toast} />
    </div>
  )
}

export function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  )
}
