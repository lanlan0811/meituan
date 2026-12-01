const { contextBridge, ipcRenderer } = require('electron')

// 渲染层只需要知道自己在哪跑、以及少量宿主信息。
// 业务数据一律走 HTTP（前后端分离），不通过 IPC 传数据；
// 唯一的例外是本地 API 令牌：它在主进程里读文件，不落到渲染层可持久化的地方。
contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  platform: process.platform,
  electronVersion: process.versions.electron,
  appVersion: process.env.npm_package_version || '0.1.0',
  apiToken: () => ipcRenderer.invoke('api:token'),
})
