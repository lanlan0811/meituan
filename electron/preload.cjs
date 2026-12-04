const { contextBridge, ipcRenderer } = require('electron')

// 渲染层只需要知道自己在哪跑、以及少量宿主信息。
// 业务数据一律走 HTTP（前后端分离），不通过 IPC 传数据；
// 例外：本地 API 令牌（主进程读文件，不落到渲染层可持久化的地方）与「诊断」入口。
contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  platform: process.platform,
  electronVersion: process.versions.electron,
  appVersion: process.env.npm_package_version || '0.1.0',
  apiToken: () => ipcRenderer.invoke('api:token'),
  paths: () => ipcRenderer.invoke('app:paths'),
  openLogs: () => ipcRenderer.invoke('app:open-logs'),
  openDataDir: () => ipcRenderer.invoke('app:open-data'),
  /** 不传参 = 只读取当前状态 */
  setAutoStart: (enabled) => ipcRenderer.invoke('app:autostart', enabled),
  /** 后端就绪时主进程会推一次，渲染层用它自动重连（首次启动后端比窗口慢） */
  onApiReady: (callback) => {
    const handler = () => callback()
    ipcRenderer.on('app:api-ready', handler)
    return () => ipcRenderer.removeListener('app:api-ready', handler)
  },
})
