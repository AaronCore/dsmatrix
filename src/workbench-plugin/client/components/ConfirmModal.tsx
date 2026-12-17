import { useEffect, useRef } from 'react'

export interface ConfirmModalProps {
  open: boolean
  eyebrow?: string
  title: string
  badge?: string
  detail: string
  children?: React.ReactNode
  tone?: 'default' | 'warning' | 'danger'
  confirmLabel: string
  cancelLabel: string
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

interface EventTargetWindow {
  addEventListener?: (type: string, listener: (event: { key?: string }) => void) => void
  removeEventListener?: (type: string, listener: (event: { key?: string }) => void) => void
}

export function ConfirmModal({
  open,
  eyebrow,
  title,
  badge,
  detail,
  children,
  tone = 'default',
  confirmLabel,
  cancelLabel,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!open || typeof document === 'undefined') return
    const previousFocus = document.activeElement as unknown as { focus?: () => void } | null
    const cancelBtn = cancelButtonRef.current as unknown as { focus?: () => void } | null
    if (cancelBtn !== null && typeof cancelBtn.focus === 'function') {
      cancelBtn.focus()
    }
    return () => {
      if (previousFocus !== null && typeof previousFocus.focus === 'function') {
        previousFocus.focus()
      }
    }
  }, [open])

  useEffect(() => {
    if (!open || typeof window === 'undefined') return
    const target = window as unknown as EventTargetWindow
    if (typeof target.addEventListener !== 'function' || typeof target.removeEventListener !== 'function') return
    const handleKeyDown = (event: { key?: string }): void => {
      if (event.key === 'Escape' && !busy) {
        onCancel()
      }
    }
    target.addEventListener('keydown', handleKeyDown)
    return () => {
      target.removeEventListener?.('keydown', handleKeyDown)
    }
  }, [open, busy, onCancel])

  if (!open) return null

  const confirmClass = tone === 'danger' ? 'dsh_wb_btn is-danger' : 'dsh_wb_btn is-primary'

  return (
    <div
      className="dsh_wb_modalBackdrop"
      role="presentation"
      onClick={() => {
        if (!busy) {
          onCancel()
        }
      }}
    >
      <div
        className={`dsh_wb_modalCard ${tone !== 'default' ? `is-${tone}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dsh-wb-modal-title"
        onClick={(event) => { event.stopPropagation() }}
      >
        {eyebrow !== undefined && eyebrow !== '' && (
          <div className="dsh_wb_modalEyebrow">{eyebrow}</div>
        )}
        <h2 id="dsh-wb-modal-title" className="dsh_wb_modalTitle">{title}</h2>
        {badge !== undefined && badge !== '' && (
          <div className="dsh_wb_modalBadge">{badge}</div>
        )}
        <p className="dsh_wb_modalDetail">{detail}</p>
        {children}
        <div className="dsh_wb_modalActions">
          <button
            ref={cancelButtonRef}
            type="button"
            className="dsh_wb_btn"
            disabled={busy}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={confirmClass}
            disabled={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
