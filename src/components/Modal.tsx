import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'

interface ModalProps {
  open: boolean
  onClose: () => void
  title: string
  /** 标题下的一句说明（诊断/设置类对话框用） */
  subtitle?: string
  /** 标题行右侧的徽标等附加内容 */
  titleExtra?: ReactNode
  /** 右上角显示关闭按钮（点遮罩/Esc 之外再多一个显式出口） */
  closeButton?: boolean
  /** 追加到 .ts-dialog 上，用来改宽度等 */
  className?: string
  children: ReactNode
  footer?: ReactNode
  /** 确认框要盖在抽屉之上：加 .ts-i-modal--confirm 抬高 z-index */
  layered?: boolean
}

/**
 * 通用对话框：复用设计系统的 .ts-i-modal / .ts-dialog。
 * 行为（Esc 关闭、锁滚动、打开即聚焦）与 Drawer 保持一致。
 */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  titleExtra,
  closeButton,
  className,
  children,
  footer,
  layered,
}: ModalProps) {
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

  const dialogClass = className ? `ts-dialog ${className}` : 'ts-dialog'

  return (
    <div className={layered ? 'ts-i-modal ts-i-modal--open ts-i-modal--confirm' : 'ts-i-modal ts-i-modal--open'}>
      <div className="ts-i-modal__scrim" onClick={onClose} />
      <div
        className={dialogClass}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={panelRef}
      >
        <div className="ts-dialog__header">
          <div className="ms-dialog-head">
            <div className="ms-dialog-head__text">
              <div className="ms-dialog-head__line">
                <h3 className="ts-dialog__title" id={titleId}>
                  {title}
                </h3>
                {titleExtra}
              </div>
              {subtitle ? <p className="ms-dialog-head__sub">{subtitle}</p> : null}
            </div>
            {closeButton ? (
              <button type="button" className="ms-dialog-close" onClick={onClose} aria-label="关闭">
                <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            ) : null}
          </div>
        </div>
        <div className="ts-dialog__body">{children}</div>
        {footer ? <div className="ts-dialog__footer">{footer}</div> : null}
      </div>
    </div>
  )
}
