import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Modal } from './modal'

export function ActionDialog({ title, children, footer, onClose, busy = false, className, modalClassName = 'modal--standard', closeOnBackdrop = true, initialFocus = 'first' }: { title: ReactNode; children: ReactNode; footer: ReactNode; onClose: () => void; busy?: boolean; className?: string; modalClassName?: string; closeOnBackdrop?: boolean; initialFocus?: 'first' | 'container' }) {
  const id = useId()
  const container = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const saving = useRef(busy)
  saving.current = busy
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const focusable = () => [...(container.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), summary, a[href], [contenteditable="true"], [tabindex="0"]') ?? [])]
    if (initialFocus === 'container') container.current?.focus()
    else focusable()[0]?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      // 只处理最上层弹窗，避免 Escape 同时关闭编辑器。 / Only the top dialog handles keyboard events.
      if (document.querySelector('dialog[open]')) return
      if ([...document.querySelectorAll('.action-dialog')].at(-1) !== container.current) return
      if (event.key === 'Escape') { event.preventDefault(); if (!saving.current) close.current() }
      if (event.key === 'Tab') {
        const items = focusable()
        if (!items.length) { event.preventDefault(); return }
        const index = items.indexOf(document.activeElement as HTMLElement)
        if (event.shiftKey && index <= 0) { event.preventDefault(); items.at(-1)?.focus() }
        else if (!event.shiftKey && (index < 0 || index === items.length - 1)) { event.preventDefault(); items[0].focus() }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown); previous?.focus() }
  }, [])
  return <div className={`action-dialog${className ? ` ${className}` : ''}`} ref={container} tabIndex={-1} onMouseDown={event => { if (closeOnBackdrop && !saving.current && (event.target as HTMLElement).classList.contains('modal-backdrop')) close.current() }}><Modal className={modalClassName} title={title} titleId={id} footer={footer}>{children}</Modal></div>
}
