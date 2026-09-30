import type { ComponentPropsWithoutRef, ReactNode } from 'react'

const withClassName = (base: string, className?: string) => className ? `${base} ${className}` : base

export function FormField({ children, className, label, ...props }: Omit<ComponentPropsWithoutRef<'label'>, 'children'> & { children: ReactNode; label: ReactNode }) {
  return <label className={withClassName('form-field', className)} {...props}>
    <span className="form-field__label">{label}</span>
    {children}
  </label>
}

export function Input({ className, ...props }: ComponentPropsWithoutRef<'input'>) {
  return <input className={withClassName('form-control form-input', className)} {...props} />
}

export function SearchInput({ className, ...props }: Omit<ComponentPropsWithoutRef<'input'>, 'type'>) {
  return <span className="search-input__wrapper"><input className={withClassName('form-control search-input', className)} type="search" {...props} /><span aria-hidden="true" className="search-input__icon" /></span>
}

export function Select({ children, className, ...props }: ComponentPropsWithoutRef<'select'>) {
  return <select className={withClassName('form-control form-select', className)} {...props}>{children}</select>
}

export function Textarea({ className, ...props }: ComponentPropsWithoutRef<'textarea'>) {
  return <textarea className={withClassName('form-control form-textarea', className)} {...props} />
}

export function Checkbox({ className, ...props }: Omit<ComponentPropsWithoutRef<'input'>, 'type'>) {
  return <input className={withClassName('form-control form-checkbox', className)} type="checkbox" {...props} />
}

export function Radio({ className, ...props }: Omit<ComponentPropsWithoutRef<'input'>, 'type'>) {
  return <input className={withClassName('form-control form-radio', className)} type="radio" {...props} />
}
