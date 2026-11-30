/// <reference types="vite/client" />

interface Window {
  /** Electron preload 注入；Web 环境下为 undefined */
  desktop?: {
    isDesktop: boolean
    platform: string
    electronVersion: string
    appVersion: string
  }
}
