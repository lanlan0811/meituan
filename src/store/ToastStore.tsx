import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface ToastOptions {
  /** toast 上的动作按钮（如「撤销」）；带动作时默认停留更久，方便点 */
  action?: ToastAction
  duration?: number
}

interface ToastValue {
  toast: string | null
  action?: ToastAction
  showToast: (message: string, options?: ToastOptions) => void
  dismissToast: () => void
}

const ToastContext = createContext<ToastValue | null>(null)

const DEFAULT_MS = 2_600
const ACTION_MS = 6_000

/** 全局轻提示：写操作结果统一走这里；mock 记录的提示带「撤销」动作 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<string | null>(null)
  const [action, setAction] = useState<ToastAction | undefined>(undefined)
  const timer = useRef<number | undefined>(undefined)

  const dismissToast = useCallback(() => {
    window.clearTimeout(timer.current)
    setToast(null)
    setAction(undefined)
  }, [])

  const showToast = useCallback((message: string, options?: ToastOptions) => {
    window.clearTimeout(timer.current)
    setToast(message)
    setAction(options?.action)
    const duration = options?.duration ?? (options?.action ? ACTION_MS : DEFAULT_MS)
    timer.current = window.setTimeout(() => {
      setToast(null)
      setAction(undefined)
    }, duration)
  }, [])

  const value = useMemo(
    () => ({ toast, action, showToast, dismissToast }),
    [toast, action, showToast, dismissToast],
  )
  return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>
}

export function useToast(): ToastValue {
  const value = useContext(ToastContext)
  if (!value) throw new Error('useToast 必须在 ToastProvider 内使用')
  return value
}
