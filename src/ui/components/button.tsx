import type { ButtonHTMLAttributes, ReactNode } from 'react'

export type ButtonVariant = 'primary' | 'secondary' | 'text'

export function Button({ children, className, type = 'button', variant = 'primary', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode, variant?: ButtonVariant }) {
  return <button className={`button button--${variant}${className ? ` ${className}` : ''}`} type={type} {...props}>{children}</button>
}
