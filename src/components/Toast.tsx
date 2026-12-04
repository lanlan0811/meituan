import type { ToastAction } from '../store/ToastStore'

export function Toast({ message, action }: { message: string | null; action?: ToastAction }) {
  if (!message) return null
  return (
    <div className="ts-i-toast-region" data-ts-position="bottom-right" role="status" aria-live="polite">
      <div className="ts-toast">
        <svg className="ts-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 6L9 17l-5-5" />
        </svg>
        <span>{message}</span>
        {action ? (
          <button
            type="button"
            className="ts-i-toast-close ts-toast__action"
            onClick={() => action.onClick()}
          >
            {action.label}
          </button>
        ) : null}
      </div>
    </div>
  )
}
