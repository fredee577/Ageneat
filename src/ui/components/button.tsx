import { forwardRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'text'

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode, variant?: ButtonVariant }>(function Button({ children, className, type = 'button', variant = 'primary', ...props }, ref) {
  return <button className={`button button--${variant}${className ? ` ${className}` : ''}`} ref={ref} type={type} {...props}>{children}</button>
})
