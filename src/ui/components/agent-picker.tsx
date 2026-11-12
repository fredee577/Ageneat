import chevronDown from '../../../asset/chevron-down.svg?raw'
import { useEffect, useRef, useState } from 'react'

export interface AgentPickerOption {
  id: string
  label: string
  icon?: string
  iconText?: string
  disabled?: boolean
}

export interface AgentPickerProps {
  className?: string
  disabled?: boolean
  label: string
  onChange: (id: string) => void
  options: readonly AgentPickerOption[]
  value: string
  variant?: 'default' | 'mini'
}

export function AgentPicker({ className = '', disabled = false, label, onChange, options, value, variant = 'default' }: AgentPickerProps) {
  const [open, setOpen] = useState(false)
  const picker = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const selected = options.find((option) => option.id === value)

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!picker.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  return <div className={`agent-picker${variant === 'mini' ? ' agent-picker--mini' : ''} ${className}`} ref={picker} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }} onKeyDown={(event) => {
    if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() }
  }}>
    <button ref={trigger} disabled={disabled} type="button" aria-label={label} aria-expanded={open} className="agent-picker__trigger" onClick={() => setOpen((current) => !current)}>
      {selected?.icon ? <img alt="" src={selected.icon} /> : selected?.iconText && <span aria-hidden="true" className="agent-picker__icon-text">{selected.iconText}</span>}<span className="agent-picker__value" title={selected?.label}>{selected?.label}</span><span aria-hidden="true" className="agent-picker__chevron" dangerouslySetInnerHTML={{ __html: chevronDown }} />
    </button>
    {open && <div className="agent-picker__options" aria-label={label}>
      {options.map((option) => <button type="button" key={option.id} disabled={option.disabled} aria-pressed={value === option.id} className="agent-picker__option" onClick={() => { onChange(option.id); setOpen(false); trigger.current?.focus() }}>
        {option.icon ? <img alt="" src={option.icon} /> : option.iconText && <span aria-hidden="true" className="agent-picker__icon-text">{option.iconText}</span>}<span title={option.label}>{option.label}</span>
      </button>)}
    </div>}
  </div>
}
