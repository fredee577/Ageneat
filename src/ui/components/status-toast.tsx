import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './status-toast.css'

export type StatusToastVariant = 'success' | 'normal' | 'warning' | 'error'

export interface StatusNotification {
  id: number
  message: string
  variant: StatusToastVariant
}

export function useStatusToast() {
  const sequence = useRef(0)
  const [notification, setNotification] = useState<StatusNotification | null>(null)
  const showToast = useCallback((message: string, variant: StatusToastVariant = 'normal') => setNotification(message ? { id: ++sequence.current, message, variant } : null), [])
  const dismissToast = useCallback(() => setNotification(null), [])
  return { notification, showToast, dismissToast }
}

export function StatusToast({ notification, onDismiss }: { notification: StatusNotification | null; onDismiss: () => void }) {
  useEffect(() => {
    if (!notification) return
    // 重复的同文案也重新计时，卸载时清理。 / Restart even for identical messages and clean up on unmount.
    const timer = window.setTimeout(onDismiss, 2000)
    return () => window.clearTimeout(timer)
  }, [notification, onDismiss])

  if (!notification) return null
  return createPortal(<div className={`status-toast status-toast--${notification.variant}`} role="status" aria-live="polite" aria-atomic="true">
    <span className="status-toast__content" key={notification.id}>
      {notification.variant === 'success' && <span aria-hidden="true" className="status-toast__icon status-toast__icon--success" />}
      {notification.variant === 'warning' && <span aria-hidden="true" className="status-toast__icon status-toast__icon--warning" />}
      {notification.variant === 'error' && <span aria-hidden="true" className="status-toast__icon status-toast__icon--error" />}
      <span>{notification.message}</span>
    </span>
  </div>, document.body)
}
