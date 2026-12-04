/** 业务错误：路由层统一映射成 { error: { code, message } } */
export type ApiErrorCode =
  | 'NOT_LOGGED_IN'
  | 'NEEDS_REAUTH'
  | 'UPSTREAM_FAILED'
  | 'PARSE_FAILED'
  | 'NOT_SUPPORTED'
  | 'LOGIN_PAGE_CHANGED'
  | 'QR_SOURCE_INVALID'
  | 'INVALID_CREDENTIALS'
  | 'CHALLENGE_EXPIRED'
  | 'SYNC_IN_PROGRESS'
  | 'BAD_REQUEST'
  | 'CONFLICT'
  | 'IRREVERSIBLE'
  | 'PROFILE_LOCKED'
  | 'RATE_LIMITED'
  | 'UNAUTHORIZED'
  | 'BAD_ORIGIN'
  | 'BAD_HOST'

const STATUS: Record<ApiErrorCode, number> = {
  NOT_LOGGED_IN: 401,
  NEEDS_REAUTH: 409,
  UPSTREAM_FAILED: 502,
  PARSE_FAILED: 500,
  NOT_SUPPORTED: 501,
  LOGIN_PAGE_CHANGED: 502,
  QR_SOURCE_INVALID: 502,
  INVALID_CREDENTIALS: 401,
  CHALLENGE_EXPIRED: 410,
  SYNC_IN_PROGRESS: 409,
  BAD_REQUEST: 400,
  CONFLICT: 409,
  IRREVERSIBLE: 409,
  PROFILE_LOCKED: 503,
  RATE_LIMITED: 429,
  UNAUTHORIZED: 401,
  BAD_ORIGIN: 403,
  BAD_HOST: 403,
}

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly detail?: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }

  get status(): number {
    return STATUS[this.code]
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}
