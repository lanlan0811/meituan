import { describe, expect, it } from 'vitest'
import { redactText, redactUrl } from './redact'

describe('探测日志脱敏', () => {
  it('URL 里的 token / sig / session 参数打码，其余保留', () => {
    const url = 'https://e.dianping.com/api/list?shopId=88421093&token=abc123&mtgsig=xyz&sessionId=1'
    const redacted = redactUrl(url)
    expect(redacted).toContain('shopId=88421093')
    expect(redacted).not.toContain('abc123')
    expect(redacted).not.toContain('xyz')
    expect(redacted).not.toContain('sessionId=1')
    expect(redacted).toContain('***')
  })

  it('非法 URL 原样返回，不抛错', () => {
    expect(redactUrl('not a url')).toBe('not a url')
  })

  it('JSON 文本里的 token / password 值打码', () => {
    const text = JSON.stringify({ token: 'secret-token', accessToken: 'another', password: 'p@ss', ok: 1 })
    const redacted = redactText(text)
    expect(redacted).not.toContain('secret-token')
    expect(redacted).not.toContain('another')
    expect(redacted).not.toContain('p@ss')
    expect(redacted).toContain('"ok":1')
  })

  it('undefined 安全返回', () => {
    expect(redactText(undefined)).toBeUndefined()
  })
})
