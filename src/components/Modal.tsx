import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'

interface ModalProps {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
  /** 确认框要盖在抽屉之上：加 .ts-i-modal--confirm 抬高 z-index */
  layered?: boolean
}

/**
 * 通用对话框：复用设计系统的 .ts-i-modal / .ts-dialog。
 * 行为（Esc 关闭、锁滚动、打开即聚焦）与 Drawer 保持一致。
 */
export function Modal({ open, onClose, title, children, footer, layered }: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null)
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
    <div className={layered ? 'ts-i-modal ts-i-modal--open ts-i-modal--confirm' : 'ts-i-modal ts-i-modal--open'}>
      <div className="ts-i-modal__scrim" onClick={onClose} />
      <div
        className="ts-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={panelRef}
      >
        <div className="ts-dialog__header">
          <h3 className="ts-dialog__title" id={titleId}>
            {title}
          </h3>
        </div>
        <div className="ts-dialog__body">{children}</div>
        {footer ? <div className="ts-dialog__footer">{footer}</div> : null}
      </div>
    </div>
  )
}
