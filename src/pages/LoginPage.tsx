import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Tabs } from '../components/Tabs'
import { api } from '../data/api'
import { ApiError } from '../data/client'
import type { LoginChallenge, QrChallenge } from '../data/types'
import { useAuth } from '../auth/AuthProvider'

type TabKey = 'qr' | 'password'

interface LoginPageProps {
  /** overlay：登录态失效后从横幅点开；gate：未登录时的整页 */
  variant?: 'gate' | 'overlay'
  onDone?: () => void
}

export function LoginPage({ variant = 'gate', onDone }: LoginPageProps) {
  const { isMock, refresh } = useAuth()
  const [tab, setTab] = useState<TabKey>('qr')
  const [qr, setQr] = useState<QrChallenge | null>(null)
  const [qrError, setQrError] = useState<string | null>(null)
  const [qrState, setQrState] = useState<'loading' | 'ready' | 'scanned' | 'expired' | 'error'>('loading')
  const [qrMessage, setQrMessage] = useState<string | null>(null)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [account, setAccount] = useState(() => window.localStorage.getItem('dental-ops:account') ?? '')
  const [password, setPassword] = useState('')
  const [challenge, setChallenge] = useState<LoginChallenge | null>(null)
  const [code, setCode] = useState('')

  const pollRef = useRef<number | undefined>(undefined)

  const finish = useCallback(() => {
    refresh()
    onDone?.()
  }, [onDone, refresh])

  const stopPolling = () => {
    window.clearInterval(pollRef.current)
    pollRef.current = undefined
  }

  const startPolling = useCallback(
    (challengeId: string) => {
      stopPolling()
      pollRef.current = window.setInterval(() => {
        void api
          .pollQr(challengeId)
          .then((result) => {
            if (result.status === 'confirmed') {
              stopPolling()
              finish()
            } else if (result.status === 'scanned') {
              setQrState('scanned')
              setQrMessage(result.message ?? '已扫码，请在手机上确认登录')
            } else if (result.status === 'expired' || result.status === 'failed') {
              stopPolling()
              setQrState('expired')
              setQrMessage(result.message ?? null)
            }
          })
          .catch(() => {
            /* 轮询失败不打断，下一次继续 */
          })
      }, 1500)
    },
    [finish],
  )

  const startQr = useCallback(async () => {
    stopPolling()
    setQrState('loading')
    setQrError(null)
    setQrMessage(null)
    try {
      const challenge = await api.startQr()
      setQr(challenge)
      setQrState('ready')
      const expiresAt = new Date(challenge.expiresAt).getTime()
      setSecondsLeft(Math.max(0, Math.round((expiresAt - Date.now()) / 1000)))
      startPolling(challenge.challengeId)
    } catch (err) {
      setQrState('error')
      setQrError(err instanceof ApiError ? err.message : '二维码获取失败')
    }
  }, [startPolling])

  useEffect(() => {
    if (tab !== 'qr') return
    if (qr) return
    void startQr()
  }, [tab, qr, startQr])

  const startBrowserLogin = useCallback(async () => {
    stopPolling()
    setQrState('loading')
    setQrError(null)
    setQrMessage(null)
    try {
      const challenge = await api.openBrowserLogin()
      setQr(challenge)
      setQrState('ready')
      setQrMessage(challenge.hint ?? '请在打开的浏览器窗口里完成登录')
      const expiresAt = new Date(challenge.expiresAt).getTime()
      setSecondsLeft(Math.max(0, Math.round((expiresAt - Date.now()) / 1000)))
      startPolling(challenge.challengeId)
    } catch (err) {
      setQrState('error')
      setQrError(err instanceof ApiError ? err.message : '打开登录窗口失败')
    }
  }, [startPolling])

  useEffect(() => {
    if (!qr) return
    const timer = window.setInterval(() => {
      const expiresAt = new Date(qr.expiresAt).getTime()
      const left = Math.max(0, Math.round((expiresAt - Date.now()) / 1000))
      setSecondsLeft(left)
      if (left === 0) {
        stopPolling()
        setQrState('expired')
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [qr])

  useEffect(() => stopPolling, [])

  const mockConfirm = async () => {
    if (!qr) return
    setBusy(true)
    setError(null)
    try {
      await api.confirmQr(qr.challengeId)
      const result = await api.pollQr(qr.challengeId)
      if (result.status === 'confirmed') {
        stopPolling()
        finish()
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '模拟扫码失败')
    } finally {
      setBusy(false)
    }
  }

  const submitPassword = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    setChallenge(null)
    try {
      window.localStorage.setItem('dental-ops:account', account)
      const result = await api.passwordLogin(account, password)
      if (result.status === 'ok') {
        setPassword('')
        finish()
        return
      }
      setChallenge(result)
      setCode('')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '登录失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const submitChallenge = async (event: FormEvent) => {
    event.preventDefault()
    if (!challenge || busy) return
    setBusy(true)
    setError(null)
    try {
      const result = await api.submitChallenge(challenge.challengeId, code)
      if (result.status === 'ok') {
        setPassword('')
        finish()
        return
      }
      setChallenge(result)
      setCode('')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '验证码提交失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={variant === 'overlay' ? 'login login--overlay' : 'login'}>
      <div className="login__brand">
        <span className="login__logo">管理系统</span>
        <p className="login__tagline">美团经营宝 · 统一运营后台</p>
        <ul className="login__points">
          <li>登录后直接进入系统界面，数据全部来自美团经营宝接口</li>
          <li>登录态保存在本机，重启后仍保持登录，除非手动退出</li>
          <li>当前为只读模式：不会向美团提交任何改价、回复或接单操作</li>
        </ul>
        <p className="login__foot">数据来源：美团经营宝 e.dianping.com</p>
      </div>

      <div className="login__card">
        <div className="login__head">
          <h1 className="login__title">登录经营宝账号</h1>
          <p className="login__sub">扫码登录走微信；账号密码遇到验证码时，验证码会显示在下面</p>
        </div>

        <Tabs<TabKey>
          value={tab}
          onChange={(next) => {
            setTab(next)
            setError(null)
            setChallenge(null)
          }}
          ariaLabel="登录方式"
          tabs={[
            { value: 'qr', label: '扫码登录' },
            { value: 'password', label: '账号密码' },
          ]}
        />

        {isMock ? (
          <p className="login__mode login__mode--demo">
            当前是<strong>演示数据源</strong>，二维码不是真实登录码，不能扫码；点下面的按钮即可进入演示数据。
          </p>
        ) : (
          <p className="login__mode">当前连接真实美团经营宝，扫码后请用微信确认登录。</p>
        )}

        {tab === 'qr' ? (
          <div className="login__panel">
            <div className={isMock ? 'login__qrbox login__qrbox--demo' : 'login__qrbox'}>
              {qrState === 'loading' ? <div className="login__qr-skeleton" aria-label="二维码加载中" /> : null}

              {isMock && qrState !== 'loading' ? (
                <div className="login__demo">
                  <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="7" height="7" rx="1" />
                    <rect x="14" y="3" width="7" height="7" rx="1" />
                    <rect x="3" y="14" width="7" height="7" rx="1" />
                    <path d="M14 14h3v3h-3zM19 19h2v2h-2z" />
                  </svg>
                  <span>演示模式</span>
                  <p>这张二维码是画的，不能扫码登录。</p>
                </div>
              ) : null}

              {!isMock && (qrState === 'ready' || qrState === 'scanned') && qr?.image ? (
                <img className="login__qr" src={qr.image} alt="微信扫码登录二维码" />
              ) : null}

              {!isMock && qr?.source === 'browser-window' ? (
                <div className="login__demo">
                  <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="4" width="18" height="16" rx="2" />
                    <path d="M3 9h18" />
                  </svg>
                  <span>已打开登录窗口</span>
                  <p>在窗口里登录一次，之后本机会记住登录态。</p>
                </div>
              ) : null}

              {qrState === 'scanned' ? (
                <div className="login__scanned" role="status">
                  <span className="login__spinner" aria-hidden="true" />
                  <span>{qrMessage ?? '已扫码，请在手机上确认登录'}</span>
                </div>
              ) : null}

              {qrState === 'expired' || qrState === 'error' ? (
                <div className="login__qrexpired">
                  <span>{qrError ?? qrMessage ?? '二维码已过期'}</span>
                  <button type="button" className="ts-btn ts-btn--sm ts-btn--secondary" onClick={() => void startQr()}>
                    {qrState === 'error' ? '重试' : '刷新二维码'}
                  </button>
                </div>
              ) : null}
            </div>

            <p className="login__hint">
              {isMock ? (
                '演示数据源：不会连接美团，也不会出现微信授权。'
              ) : qr?.source === 'browser-window' ? (
                <>
                  已打开浏览器登录窗口，在窗口里登录一次即可
                  {secondsLeft > 0 ? <span className="login__count">{secondsLeft}s</span> : null}
                </>
              ) : qrState === 'ready' || qrState === 'scanned' ? (
                <>
                  请用<strong>微信</strong>扫一扫，扫完在手机上点「允许」
                  {secondsLeft > 0 ? <span className="login__count">{secondsLeft}s</span> : null}
                </>
              ) : qrState === 'error' ? (
                '扫码没成功，可以改用「账号密码」或「在浏览器窗口中登录」。'
              ) : (
                qr?.hint ?? '二维码有效期 3 分钟，过期后可刷新'
              )}
            </p>

            {!isMock && qr?.source && qr.source !== 'browser-window' ? (
              <p className="login__hint login__source">二维码来源：{qr.source}（只认这个域名的登录码）</p>
            ) : null}

            {isMock ? (
              <button
                type="button"
                className="ts-btn ts-btn--secondary login__mock"
                onClick={() => void mockConfirm()}
                disabled={busy || qrState !== 'ready'}
              >
                模拟扫码成功（演示数据源）
              </button>
            ) : null}

            {!isMock ? (
              <button
                type="button"
                className="ts-btn ts-btn--secondary login__mock"
                onClick={() => void startBrowserLogin()}
                disabled={busy}
              >
                在浏览器窗口中登录（扫码失败时用这个）
              </button>
            ) : null}

            <button type="button" className="ts-linkbtn" onClick={() => void startQr()} disabled={busy}>
              刷新二维码
            </button>
          </div>
        ) : (
          <div className="login__panel">
            {challenge ? (
              <form className="login__form" onSubmit={submitChallenge}>
                <label className="login__field">
                  <span className="login__label">验证码</span>
                  {challenge.image ? <img className="login__captcha" src={challenge.image} alt="图形验证码" /> : null}
                  <input
                    className="ts-input"
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    placeholder={challenge.type === 'sms' ? '短信验证码' : '请输入验证码'}
                    autoComplete="one-time-code"
                    inputMode="numeric"
                  />
                </label>
                <p className="login__hint">{challenge.hint ?? '请输入验证码'}</p>
                <div className="login__actions">
                  <button type="button" className="ts-btn ts-btn--secondary" onClick={() => setChallenge(null)}>
                    返回
                  </button>
                  <button type="submit" className="ts-btn ts-btn--primary" disabled={busy || !code.trim()}>
                    {busy ? '验证中…' : '继续登录'}
                  </button>
                </div>
              </form>
            ) : (
              <form className="login__form" onSubmit={submitPassword}>
                <label className="login__field">
                  <span className="login__label">账号</span>
                  <input
                    className="ts-input"
                    value={account}
                    onChange={(event) => setAccount(event.target.value)}
                    placeholder="经营宝账号（手机号 / 子账号）"
                    autoComplete="username"
                    required
                  />
                </label>
                <label className="login__field">
                  <span className="login__label">密码</span>
                  <input
                    className="ts-input"
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="登录密码"
                    autoComplete="current-password"
                    required
                  />
                </label>
                <p className="login__hint">
                  密码只在内存中传给经营宝登录页，不落盘、不写日志；「记住账号」只存账号名。
                </p>
                <div className="login__actions">
                  <button type="submit" className="ts-btn ts-btn--primary" disabled={busy}>
                    {busy ? '登录中…' : '登录'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {error ? <p className="login__error">{error}</p> : null}

        <p className="login__tips">
          遇到滑块验证时请改用扫码登录（系统不做滑块自动化）；登录后会话由后端保活，关掉窗口也不会掉线。
        </p>
      </div>
    </div>
  )
}
