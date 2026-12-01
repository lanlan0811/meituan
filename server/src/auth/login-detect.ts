/** 登录页文本 → 登录阶段。纯函数，便于单测，不依赖浏览器。 */
export type LoginStage =
  | 'waiting_scan'
  | 'scanned'
  | 'confirmed'
  | 'expired'
  | 'slider'
  | 'unknown'

const SCANNED = /扫描成功|扫码成功|已扫码|已扫描|请在手机|手机上确认|确认登录/
const EXPIRED = /二维码.*(过期|失效)|二维码已失效|刷新二维码|请点击刷新/
const SLIDER = /滑块|拖动|安全验证/
const CONFIRMED = /登录成功|已登录/

export function detectLoginStage(text: string): LoginStage {
  const value = (text ?? '').replace(/\s+/g, '')
  if (!value) return 'unknown'
  if (CONFIRMED.test(value)) return 'confirmed'
  if (SLIDER.test(value)) return 'slider'
  if (SCANNED.test(value)) return 'scanned'
  if (EXPIRED.test(value)) return 'expired'
  return 'waiting_scan'
}
