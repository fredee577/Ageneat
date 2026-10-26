import type { ButtonHTMLAttributes } from 'react'

export function CloseButton({ label, className = '', ...props }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> & { label: string }) {
  return <button {...props} type="button" aria-label={label} className={`close-button ${className}`}><svg aria-hidden="true" focusable="false" width="10" height="10" viewBox="5.25 5.25 13.5 13.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12" /></svg></button>
}
