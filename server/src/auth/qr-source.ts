/**
 * 微信扫码登录码校验。
 * 经营宝登录页上还有一张「下载经营宝 App」的静态二维码（ecom 页面，80×80），
 * 拿错就会让用户微信扫到下载页。这里用 host + 路径 + 尺寸三重校验把下载码挡在外面。
 */
export interface QrSource {
  host: string
  src: string
  naturalWidth: number
}

export function isValidWechatQr(source: QrSource): boolean {
  if (!source || typeof source !== 'object') return false
  if (source.host !== 'open.weixin.qq.com') return false
  if (!String(source.src ?? '').startsWith('/connect/qrcode')) return false
  // 微信登录码是 160×160（naturalWidth=160）；下载码只有 80
  return Number(source.naturalWidth) >= 120
}
