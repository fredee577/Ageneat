import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface StatusNotification { id: number; message: string }

export function useStatusToast() {
  const sequence = useRef(0)
  const [notification, setNotification] = useState<StatusNotification | null>(null)
  const showToast = useCallback((message: string) => setNotification(message ? { id: ++sequence.current, message } : null), [])
  const dismissToast = useCallback(() => setNotification(null), [])
  return { notification, showToast, dismissToast }
}

export function StatusToast({ notification, onDismiss }: { notification: StatusNotification | null; onDismiss: () => void }) {
  useEffect(() => {
    if (!notification) return
    // 重复的同文案也重新计时，卸载时清理。 / Restart even for identical messages and clean up on unmount.
    const timer = window.setTimeout(onDismiss, 1000)
    return () => window.clearTimeout(timer)
  }, [notification, onDismiss])

  if (!notification) return null
  return createPortal(<div className="status-toast" role="status" aria-live="polite" aria-atomic="true">
    <span key={notification.id}>{notification.message}</span>
  </div>, document.body)
}
