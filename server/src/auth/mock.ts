import { randomUUID } from 'node:crypto'
import type {
  AccountInfo,
  ChallengeSubmitResult,
  LoginChallenge,
  PasswordLoginResult,
  QrChallenge,
  QrStatusResponse,
} from '../../../shared/domain'
import { ApiError } from '../api-error'
import { nowIso } from '../config'
import type { AuthProvider, KeepAliveResult } from './provider'

const QR_TTL_MS = 120_000
const CHALLENGE_TTL_MS = 5 * 60_000
const DEMO_ACCOUNT: AccountInfo = { name: '演示账号', storeCount: 5 }

interface QrState {
  id: string
  createdAt: number
  expiresAt: number
  scanned: boolean
  confirmed: boolean
}

interface ChallengeState {
  id: string
  type: 'captcha' | 'sms'
  code: string
  createdAt: number
  hint?: string
}

/** 生成一张「看起来像二维码」的 SVG（不承载真实内容，仅演示/测试用） */
function qrSvg(seed: string): string {
  const size = 25
  const cell = 8
  const margin = 2
  const px = (size + margin * 2) * cell
  const bits: boolean[] = []
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  for (let i = 0; i < size * size; i += 1) {
    hash ^= hash << 13
    hash ^= hash >>> 17
    hash ^= hash << 5
    bits.push((hash & 0xffff) % 100 < 47)
  }
  const isFinder = (x: number, y: number) =>
    (x < 7 && y < 7) || (x >= size - 7 && y < 7) || (x < 7 && y >= size - 7)

  let rects = ''
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (isFinder(x, y)) continue
      if (!bits[y * size + x]) continue
      rects += `<rect x="${(x + margin) * cell}" y="${(y + margin) * cell}" width="${cell}" height="${cell}"/>`
    }
  }
  const finder = (fx: number, fy: number) => {
    const x = (fx + margin) * cell
    const y = (fy + margin) * cell
    return (
      `<rect x="${x}" y="${y}" width="${cell * 7}" height="${cell * 7}" fill="none" stroke="currentColor" stroke-width="${cell}"/>` +
      `<rect x="${x + cell * 2}" y="${y + cell * 2}" width="${cell * 3}" height="${cell * 3}"/>`
    )
  }
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${px} ${px}" role="img" aria-label="演示二维码">` +
    `<rect width="${px}" height="${px}" fill="#ffffff"/><g fill="#18181b" color="#18181b">${rects}` +
    finder(0, 0) +
    finder(size - 7, 0) +
    finder(0, size - 7) +
    `</g></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function captchaSvg(code: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="44" viewBox="0 0 120 44">` +
    `<rect width="120" height="44" rx="6" fill="#f4f4f5"/>` +
    `<path d="M8 30 L32 14 M44 34 L62 10 M74 32 L96 12 M100 34 L114 18" stroke="#d4d4d8" stroke-width="2"/>` +
    `<text x="60" y="30" font-family="monospace" font-size="22" font-weight="700" fill="#18181b" text-anchor="middle" transform="rotate(-6 60 22)">${code}</text>` +
    `</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/**
 * 演示用登录实现：不访问美团，用于本地/自动化验证整条登录链路。
 * 行为可以预测：密码 ≥ 6 位即成功；账号里带 `captcha` 会先要求图形验证码（固定 1234）。
 */
export class MockAuthProvider implements AuthProvider {
  readonly kind = 'mock' as const
  private readonly qr = new Map<string, QrState>()
  private readonly challenges = new Map<string, ChallengeState>()

  async startQr(): Promise<QrChallenge> {
    const id = randomUUID()
    const createdAt = Date.now()
    this.qr.set(id, { id, createdAt, expiresAt: createdAt + QR_TTL_MS, scanned: false, confirmed: false })
    return {
      challengeId: id,
      image: qrSvg(id),
      expiresAt: new Date(createdAt + QR_TTL_MS).toISOString(),
      hint: '演示数据源：点「模拟扫码成功」即可进入系统',
    }
  }

  async confirmQr(challengeId: string): Promise<void> {
    const state = this.qr.get(challengeId)
    if (!state) throw new ApiError('CHALLENGE_EXPIRED', '二维码已过期，请刷新')
    state.scanned = true
    state.confirmed = true
  }

  /** 只进入「已扫码，等待确认」状态，用于验证前端提示 */
  async scanQr(challengeId: string): Promise<void> {
    const state = this.qr.get(challengeId)
    if (!state) throw new ApiError('CHALLENGE_EXPIRED', '二维码已过期，请刷新')
    state.scanned = true
  }

  async pollQr(challengeId: string): Promise<QrStatusResponse> {
    const state = this.qr.get(challengeId)
    if (!state) return { status: 'expired', message: '二维码已过期，请刷新' }
    if (Date.now() > state.expiresAt) {
      this.qr.delete(challengeId)
      return { status: 'expired', message: '二维码已过期，请刷新' }
    }
    if (state.confirmed) {
      this.qr.delete(challengeId)
      return { status: 'confirmed', account: DEMO_ACCOUNT }
    }
    if (state.scanned) return { status: 'scanned' }
    return { status: 'pending' }
  }

  async password(account: string, password: string): Promise<PasswordLoginResult> {
    const name = account.trim()
    if (!name || password.length < 6) {
      throw new ApiError('INVALID_CREDENTIALS', '账号或密码不正确')
    }
    if (name.includes('captcha')) {
      return this.issueChallenge('captcha', '演示：验证码固定为 1234')
    }
    return { status: 'ok', account: { name: `${name}（演示）`, storeCount: 5 } }
  }

  async submitChallenge(challengeId: string, code: string): Promise<ChallengeSubmitResult> {
    const state = this.challenges.get(challengeId)
    if (!state) throw new ApiError('CHALLENGE_EXPIRED', '验证码已过期，请重新登录')
    if (Date.now() - state.createdAt > CHALLENGE_TTL_MS) {
      this.challenges.delete(challengeId)
      throw new ApiError('CHALLENGE_EXPIRED', '验证码已过期，请重新登录')
    }
    if (code.trim() !== state.code) {
      const next = this.issueChallenge(state.type as 'captcha' | 'sms', '验证码不正确，请重试')
      return next
    }
    this.challenges.delete(challengeId)
    return { status: 'ok', account: DEMO_ACCOUNT }
  }

  async keepAlive(): Promise<KeepAliveResult> {
    return { ok: true }
  }

  async logout(): Promise<void> {
    this.qr.clear()
    this.challenges.clear()
  }

  private issueChallenge(type: 'captcha' | 'sms', hint: string): LoginChallenge {
    const id = randomUUID()
    this.challenges.set(id, { id, type, code: '1234', createdAt: Date.now(), hint })
    return {
      status: 'challenge',
      challengeId: id,
      type,
      image: type === 'captcha' ? captchaSvg('1234') : undefined,
      hint,
    }
  }
}

export const __testing = { qrSvg, captchaSvg, nowIso }
