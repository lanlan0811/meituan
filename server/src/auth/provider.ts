import type { Page } from 'playwright-core'
import type {
  ChallengeSubmitResult,
  PasswordLoginResult,
  QrChallenge,
  QrStatusResponse,
} from '../../../shared/domain'

export interface KeepAliveResult {
  ok: boolean
  reason?: string
}

export interface AuthProvider {
  readonly kind: 'mock' | 'merchant-web'
  startQr(): Promise<QrChallenge>
  pollQr(challengeId: string): Promise<QrStatusResponse>
  password(account: string, password: string): Promise<PasswordLoginResult>
  submitChallenge(challengeId: string, code: string): Promise<ChallengeSubmitResult>
  keepAlive(): Promise<KeepAliveResult>
  logout(): Promise<void>
  /** 仅真实通道：返回已登录的页面，采集器复用同一个浏览器上下文 */
  page?(): Promise<Page>
  /** 仅真实通道：打开一个可见浏览器窗口让用户手动登录（返回待轮询的 challenge） */
  openLoginWindow?(): Promise<QrChallenge>
  /** 仅真实通道：确保页面在经营宝域名下（采集/保活前调用） */
  ensureReady?(): Promise<Page>
  /** 仅真实通道：当前登录态是否仍然有效（用于会话自愈，不必让用户重新登录） */
  verifySession?(): Promise<boolean>
  /** 仅 mock 数据源：模拟一次扫码成功，给自动化测试和本地演示用 */
  confirmQr?(challengeId: string): Promise<void>
  /** 仅 mock 数据源：只标记「已扫码」，不完成登录（用于验证「已扫码」提示） */
  scanQr?(challengeId: string): Promise<void>
}
