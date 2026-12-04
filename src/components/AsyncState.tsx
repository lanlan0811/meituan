import type { ReactNode } from 'react'
import { ApiError, describeError } from '../data/client'

export function PageSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="ms-body" aria-busy="true" aria-label="加载中">
      <div className="ms-card ms-skel-card">
        <div className="ms-skel ms-skel--title" />
        <div className="ms-skel ms-skel--line" />
      </div>
      <div className="ms-card ms-skel-card">
        <div className="ms-skel ms-skel--title" />
        {Array.from({ length: rows }, (_, index) => (
          <div className="ms-skel ms-skel--line" key={index} />
        ))}
      </div>
    </div>
  )
}

export function PageError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message =
    error instanceof ApiError
      ? describeError(error, '加载失败，请稍后重试')
      : error instanceof Error
        ? error.message
        : '加载失败，请稍后重试'
  return (
    <div className="ms-body">
      <div className="ms-card ms-empty-card">
        <p className="ms-empty-card__title">数据没加载出来</p>
        <p className="ms-empty-card__hint">{message}</p>
        {onRetry ? (
          <button type="button" className="ts-btn ts-btn--secondary" onClick={onRetry}>
            重试
          </button>
        ) : null}
      </div>
    </div>
  )
}

export function EmptyState({ title, hint }: { title: string; hint?: ReactNode }) {
  return (
    <div className="ms-card ms-empty-card">
      <p className="ms-empty-card__title">{title}</p>
      {hint ? <p className="ms-empty-card__hint">{hint}</p> : null}
    </div>
  )
}

export function DataStamp({ updatedAt, stale }: { updatedAt?: string; stale?: boolean }) {
  if (!updatedAt) return null
  const time = new Date(updatedAt)
  const label = `${String(time.getMonth() + 1).padStart(2, '0')}-${String(time.getDate()).padStart(2, '0')} ${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`
  return (
    <span className={stale ? 'ms-stamp ms-stamp--stale' : 'ms-stamp'}>
      {stale ? '数据截至' : '更新于'} {label}
    </span>
  )
}
