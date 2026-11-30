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
  /** 仅 mock 数据源：模拟一次扫码成功，给自动化测试和本地演示用 */
  confirmQr?(challengeId: string): Promise<void>
}
