import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { App } from './App'
import './styles/tokens.css'
import './styles/components.css'
import './styles/pages.css'

// 用 HashRouter 而不是 BrowserRouter：
// Electron 生产环境走 file:// 加载 dist/index.html，History 路由刷新会 404，
// Hash 路由在 file:// 与 http:// 下都能直接打开深链接。
const container = document.getElementById('root')
if (!container) throw new Error('找不到 #root 挂载点')

createRoot(container).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
)
