/// <reference types="vite/client" />

interface Window {
  /** Electron preload 注入；Web 环境下为 undefined */
  desktop?: {
    isDesktop: boolean
    platform: string
    electronVersion: string
    appVersion: string
    /** 读后端数据目录里的 api-token（本地 API 令牌），Web 环境没有 */
    apiToken?: () => Promise<string>
  }
}
