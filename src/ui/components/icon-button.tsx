import { forwardRef } from 'react'
import type { ButtonHTMLAttributes } from 'react'

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  iconSrc?: string
  label: string
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({ className, iconSrc = '/asset/shiningstar.svg', label, type = 'button', ...props }, ref) {
  return <button aria-label={label} className={`icon-button${className ? ` ${className}` : ''}`} ref={ref} type={type} {...props}><img alt="" src={iconSrc} /></button>
})
