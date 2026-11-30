const SENSITIVE_PARAM = /token|ticket|sig|cookie|session|auth|password|secret/i
const SENSITIVE_TEXT = /("(?:token|ticket|mtgsig|accessToken|refreshToken|password|secret)"\s*:\s*")[^"]*(")/gi

/** 探测日志脱敏：URL 里的 token/sig 类查询参数一律打码 */
export function redactUrl(raw: string): string {
  try {
    const url = new URL(raw)
    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE_PARAM.test(key)) url.searchParams.set(key, '***')
    }
    return url.toString()
  } catch {
    return raw
  }
}

/** 探测日志脱敏：JSON 文本里的 token / 密码类字段打码 */
export function redactText(text: string | undefined): string | undefined {
  if (!text) return undefined
  return text.replace(SENSITIVE_TEXT, '$1***$2')
}
