import type { ReactNode } from 'react'

export interface ListContainerItem {
  id: string
  label: ReactNode
  leading?: ReactNode
  action?: ReactNode
  trailing?: ReactNode
  title?: string
  disabled?: boolean
}

interface ListContainerProps {
  label: string
  items: readonly ListContainerItem[]
  activeId: string | null
  onSelect: (id: string | null) => void
  collapsible?: boolean
  controlsId?: string
  className?: string
  loading?: boolean
  placeholder?: ReactNode
}

export function ListContainer({ label, items, activeId, onSelect, collapsible = false, controlsId, className = '', loading, placeholder }: ListContainerProps) {
  return <nav data-custom-scrollbar className={`list-container ${className}`} aria-label={label} aria-busy={loading}>
    {placeholder ?? items.map((item) => <div key={item.id} className={`list-container__row${activeId === item.id ? ' is-active' : ''}${item.action ? ' has-action' : ''}`}><button type="button" title={item.title} disabled={item.disabled}
      className={`list-container__item${activeId === item.id ? ' is-active' : ''}`}
      aria-expanded={controlsId ? activeId === item.id : undefined} aria-controls={controlsId}
      aria-pressed={controlsId ? undefined : activeId === item.id}
      onClick={() => onSelect(collapsible && activeId === item.id ? null : item.id)}>
      <span aria-hidden="true" className="list-container__arrow"><span className="ui-symbol ui-symbol--chevron-right" /></span>
      <span className="list-container__content">{item.leading}<span className="list-container__label">{item.label}</span>{item.trailing}</span>
    </button>{item.action && <span className="list-container__action">{item.action}</span>}</div>)}
  </nav>
}
