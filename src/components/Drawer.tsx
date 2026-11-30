import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'

interface DrawerProps {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
}

/** 右侧抽屉：样式复用设计系统的 .ts-i-drawer，行为用 React 管（ESC 关闭、锁滚动、打开即聚焦）。 */
export function Drawer({ open, onClose, title, children, footer }: DrawerProps) {
  const panelRef = useRef<HTMLElement>(null)
  const titleId = useId()

  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panelRef.current?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previous
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="ts-i-drawer ts-i-drawer--open" data-ts-side="right">
      <div className="ts-i-drawer__scrim" onClick={onClose} />
      <aside
        className="ts-i-drawer__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={panelRef}
      >
        <div className="ts-i-drawer__header">
          <h3 className="ts-i-drawer__title" id={titleId}>
            {title}
          </h3>
          <button type="button" className="ts-icon-btn" onClick={onClose} aria-label="关闭">
            <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="ts-i-drawer__body">{children}</div>
        {footer ? <div className="ts-i-drawer__footer">{footer}</div> : null}
      </aside>
    </div>
  )
}
