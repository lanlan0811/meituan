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
    /** 数据目录 / 日志目录（诊断用） */
    paths?: () => Promise<{ dataDir: string; logDir: string }>
    openLogs?: () => Promise<string>
    openDataDir?: () => Promise<string>
    /** 读/写开机自启（不传参 = 只读取当前状态） */
    setAutoStart?: (enabled?: boolean) => Promise<boolean>
    /** 后端就绪时主进程推送；返回取消订阅函数 */
    onApiReady?: (callback: () => void) => () => void
  }
}
