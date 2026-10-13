import type { MouseEventHandler } from 'react'

type TagAction =
  | { onClick?: MouseEventHandler<HTMLButtonElement>; onRemove?: never; removeLabel?: never }
  | { onClick?: never; onRemove: MouseEventHandler<HTMLButtonElement>; removeLabel: string }

export type TagProps = TagAction & {
  label: string
  selected?: boolean
  disabled?: boolean
  size?: 'small' | 'regular'
  variant?: 'default' | 'outline'
}

export function Tag({ label, selected = false, disabled = false, size = 'regular', variant = 'default', onClick, onRemove, removeLabel }: TagProps) {
  const className = `tag tag--${size}${variant === 'outline' ? ' tag--outline' : ''}${selected ? ' is-selected' : ''}${disabled ? ' is-disabled' : ''}`
  if (onClick) return <button type="button" className={className} aria-pressed={selected} disabled={disabled} onClick={onClick} title={label}><span className="tag__label">{label}</span></button>
  return <span className={className} title={label} aria-disabled={disabled || undefined}>
    <span className="tag__label">{label}</span>
    {onRemove && <button type="button" className="tag__remove" aria-label={removeLabel} disabled={disabled} onClick={onRemove}><svg aria-hidden="true" viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8" /></svg></button>}
  </span>
}

export function TagAddButton({ label, disabled = false, onClick }: { label: string; disabled?: boolean; onClick: MouseEventHandler<HTMLButtonElement> }) {
  return <button type="button" className="tag tag--regular tag--add" aria-label={label} title={label} disabled={disabled} onClick={onClick}><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" vectorEffect="non-scaling-stroke" /></svg></button>
}
