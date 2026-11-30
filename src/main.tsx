import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { App } from './App'
import './styles/tokens.css'
import './styles/components.css'
import './styles/pages.css'
import './styles/login.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
})

// 用 HashRouter 而不是 BrowserRouter：
// Electron 生产环境走 app:// 协议加载 dist/index.html，History 路由刷新会 404，
// Hash 路由在 app:// 与 http:// 下都能直接打开深链接。
const container = document.getElementById('root')
if (!container) throw new Error('找不到 #root 挂载点')

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <HashRouter>
        <App />
      </HashRouter>
    </QueryClientProvider>
  </StrictMode>,
)
