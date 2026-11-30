import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 渲染层同时服务两种运行方式：
// - Web：`pnpm dev`（http://localhost:5173），用于真机浏览器验证
// - 桌面：Electron 加载 `dist/index.html`，因此 base 必须用相对路径
export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
  },
})
