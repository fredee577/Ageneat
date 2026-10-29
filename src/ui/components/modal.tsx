import type { ReactNode } from 'react'

interface ModalProps {
  children?: ReactNode
  className?: string
  footer?: ReactNode
  title: ReactNode
  titleId: string
}

export function Modal({ children, className, footer, title, titleId }: ModalProps) {
  return <div className="modal-backdrop" role="presentation">
    <section aria-labelledby={titleId} aria-modal="true" className={`modal${className ? ` ${className}` : ''}`} role="dialog">
      <h2 className="modal__title" id={titleId}>{title}</h2>
      <div data-custom-scrollbar className="modal__body">{children}</div>
      {footer && <footer className="modal__footer">{footer}</footer>}
    </section>
  </div>
}
