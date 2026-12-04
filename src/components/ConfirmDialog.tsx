import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Modal } from './Modal'

interface ConfirmDialogProps {
  open: boolean
  title: string
  description?: ReactNode
  /** 额外内容（表单、勾选清单等） */
  children?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  /** 真实通道：必须勾选「我已知晓不可撤销」才能提交 */
  irreversible?: boolean
  busy?: boolean
  onConfirm: () => void
  onClose: () => void
}

/**
 * 写操作确认框。
 *
 * - mock：说明「提交后可在操作记录里撤销」；
 * - 真实通道：红色警示 + 必须勾选「我已知晓不可撤销」才允许提交。
 */
export function ConfirmDialog({
  open,
  title,
  description,
  children,
  confirmLabel = '确认提交',
  cancelLabel = '取消',
  irreversible = false,
  busy = false,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const [acknowledged, setAcknowledged] = useState(false)

  useEffect(() => {
    if (!open) setAcknowledged(false)
  }, [open])

  const blocked = irreversible && !acknowledged

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      layered
      footer={
        <>
          <button type="button" className="ts-btn ts-btn--secondary" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className="ts-btn ts-btn--primary"
            onClick={onConfirm}
            disabled={busy || blocked}
          >
            {busy ? '提交中…' : confirmLabel}
          </button>
        </>
      }
    >
      {description ? <p className="ms-confirm__desc">{description}</p> : null}
      {children}

      {irreversible ? (
        <div className="ms-confirm__warn">
          <strong>提交后不可撤销</strong>
          <span>
            真实通道会直接写到美团，发布后只能追评或再次改价；本系统不提供回滚，也不会自动重试。
          </span>
          <label className="ts-check">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(event) => setAcknowledged(event.target.checked)}
            />
            <span className="ts-check__box" />
            <span className="ts-check__label">我已知晓不可撤销</span>
          </label>
        </div>
      ) : (
        <div className="ms-confirm__undo">
          <span>模拟数据：提交后可以在「操作记录」里撤销这次修改。</span>
        </div>
      )}
    </Modal>
  )
}
