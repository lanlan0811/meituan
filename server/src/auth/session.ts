import type { AccountInfo, SessionInfo, SessionStatus } from '../../../shared/domain'
import type { Db } from '../db'
import { nowIso } from '../config'

interface PersistedSession {
  status: SessionStatus
  account?: AccountInfo
  lastLoginAt?: string
  lastKeepAliveAt?: string
}

const KEY = 'session'

/**
 * 登录态：落库到 kv(session)，进程重启后自动恢复。
 * 真正的长期有效性靠 storageState + 保活，这里只记录“我们认为是登录的”。
 */
export class SessionStore {
  private state: PersistedSession

  constructor(private readonly db: Db) {
    const hit = this.db.getRaw<PersistedSession>(KEY)
    this.state = hit?.value ?? { status: 'none' }
  }

  info(): SessionInfo {
    return {
      loggedIn: this.state.status === 'active',
      status: this.state.status,
      account: this.state.account,
      lastLoginAt: this.state.lastLoginAt,
      lastKeepAliveAt: this.state.lastKeepAliveAt,
      expiresHint: '由美团经营宝控制；本机常驻保活可显著延长有效期',
      checkedAt: nowIso(),
    }
  }

  isActive(): boolean {
    return this.state.status === 'active'
  }

  account(): AccountInfo | undefined {
    return this.state.account
  }

  login(account: AccountInfo): SessionInfo {
    this.state = { status: 'active', account, lastLoginAt: nowIso(), lastKeepAliveAt: nowIso() }
    this.persist()
    return this.info()
  }

  touch(): void {
    if (this.state.status !== 'active') return
    this.state.lastKeepAliveAt = nowIso()
    this.persist()
  }

  markExpired(): void {
    this.state.status = 'expired'
    this.persist()
  }

  logout(): void {
    this.state = { status: 'none' }
    this.persist()
  }

  /** 未登录时直接抛 401，路由里不用每个都判断 */
  requireActive(): void {
    if (this.state.status === 'active') return
    throw new Error(this.state.status === 'expired' ? 'SESSION_EXPIRED' : 'SESSION_NONE')
  }

  private persist(): void {
    this.db.setRaw(KEY, this.state)
  }
}
