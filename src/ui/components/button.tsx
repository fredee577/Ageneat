import { forwardRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

export type ButtonVariant = 'primary' | 'danger' | 'secondary' | 'outline' | 'ghost' | 'text'

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode, variant?: ButtonVariant }>(function Button({ children, className, type = 'button', variant = 'primary', ...props }, ref) {
  return <button className={`button button--${variant}${className ? ` ${className}` : ''}`} ref={ref} type={type} {...props}>{children}</button>
})

export interface IconTextButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode
  iconSrc?: string
  variant?: ButtonVariant
}

export const IconTextButton = forwardRef<HTMLButtonElement, IconTextButtonProps>(function IconTextButton({ children, className, iconSrc = '/asset/shiningstar.svg', variant, ...props }, ref) {
  return <Button {...props} className={`icon-text-button${className ? ` ${className}` : ''}`} ref={ref} variant={variant}><img alt="" src={iconSrc} />{children}</Button>
})
