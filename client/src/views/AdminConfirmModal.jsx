import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AdminConfirmContext } from '../controllers/useAdminConfirm.js'

function ConfirmToneIcon({ tone }) {
  if (tone === 'danger') {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 9v4" />
        <path d="M12 17h.01" />
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      </svg>
    )
  }
  if (tone === 'warning') {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v4" />
        <path d="M12 16h.01" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  )
}

export function AdminConfirmProvider({ children }) {
  const [dialog, setDialog] = useState(null)
  const resolverRef = useRef(null)

  const closeWith = useCallback((accepted) => {
    const resolve = resolverRef.current
    resolverRef.current = null
    setDialog(null)
    if (resolve) resolve(Boolean(accepted))
  }, [])

  const confirmAction = useCallback((options) => {
    const normalized = typeof options === 'string'
      ? { title: 'Confirm action', description: options }
      : (options || {})

    return new Promise((resolve) => {
      if (resolverRef.current) {
        resolverRef.current(false)
      }
      resolverRef.current = resolve
      setDialog({
        kicker: normalized.kicker || 'CONFIRM ACTION',
        title: normalized.title || 'Are you sure?',
        description: normalized.description || '',
        note: normalized.note || '',
        confirmLabel: normalized.confirmLabel || 'Confirm',
        cancelLabel: normalized.cancelLabel || 'Cancel',
        tone: normalized.tone || 'danger', // 'danger' | 'warning' | 'primary'
      })
    })
  }, [])

  useEffect(() => {
    if (!dialog) return undefined
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeWith(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [dialog, closeWith])

  useEffect(() => () => {
    if (resolverRef.current) {
      resolverRef.current(false)
      resolverRef.current = null
    }
  }, [])

  return (
    <AdminConfirmContext.Provider value={confirmAction}>
      {children}
      {dialog && createPortal(
        <div
          className="admin-modal-backdrop nested-backdrop sa-confirm-backdrop"
          onMouseDown={(event) => {
            event.stopPropagation()
            if (event.target === event.currentTarget) closeWith(false)
          }}
        >
          <section
            className={`admin-dialog sa-confirm-dialog is-${dialog.tone}`}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="sa-confirm-title"
            aria-describedby="sa-confirm-desc"
          >
            <div className="sa-confirm-head">
              <span className={`sa-confirm-icon is-${dialog.tone}`} aria-hidden="true">
                <ConfirmToneIcon tone={dialog.tone} />
              </span>
              <div className="sa-confirm-title-wrap">
                <span className="admin-kicker">{dialog.kicker}</span>
                <h2 id="sa-confirm-title">{dialog.title}</h2>
              </div>
              <button
                type="button"
                className="icon-button sa-confirm-close"
                onClick={() => closeWith(false)}
                aria-label="Close confirmation dialog"
              >
                ×
              </button>
            </div>

            <div className="sa-confirm-body">
              {dialog.description && (
                <p id="sa-confirm-desc" className="sa-confirm-desc">
                  {dialog.description}
                </p>
              )}
              {dialog.note && (
                <div className={`sa-confirm-note is-${dialog.tone}`} role="note">
                  {dialog.note}
                </div>
              )}
            </div>

            <div className="sa-confirm-actions">
              <button
                type="button"
                className="admin-secondary-button"
                onClick={() => closeWith(false)}
              >
                {dialog.cancelLabel}
              </button>
              <button
                type="button"
                className={
                  dialog.tone === 'danger'
                    ? 'admin-danger-button'
                    : dialog.tone === 'warning'
                      ? 'admin-warning-button'
                      : 'admin-primary-button'
                }
                onClick={() => closeWith(true)}
                autoFocus
              >
                {dialog.confirmLabel}
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </AdminConfirmContext.Provider>
  )
}
