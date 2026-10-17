import type { ReactNode } from 'react'

interface CollapsibleStageProps {
  children?: ReactNode
  className?: string
  collapseLabel?: string
  description?: ReactNode
  expandLabel?: string
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
  status?: ReactNode
  title: ReactNode
  titleLevel?: 'h1' | 'h2'
}

export function CollapsibleStage({
  children,
  className,
  collapseLabel,
  description,
  expandLabel,
  expanded,
  onExpandedChange,
  status,
  title,
  titleLevel = 'h2',
}: CollapsibleStageProps) {
  const Title = titleLevel
  const canToggle = expanded !== undefined && onExpandedChange !== undefined
  const isOpen = !canToggle || expanded

  return <section className={`collapsible-stage${className ? ` ${className}` : ''}`}>
    <header className="collapsible-stage__header">
      <div className="collapsible-stage__identity">
        {canToggle && <button
          aria-expanded={expanded}
          aria-label={expanded ? collapseLabel : expandLabel}
          className="collapsible-stage__toggle"
          onClick={() => onExpandedChange(!expanded)}
          type="button"
        >
          <span aria-hidden="true" className={`ui-symbol ui-symbol--${expanded ? 'minus' : 'plus'}`} />
        </button>}
        <Title className="collapsible-stage__title">{title}</Title>
        {description && <p className="collapsible-stage__description">{description}</p>}
      </div>
      {status && <div className="collapsible-stage__status">{status}</div>}
    </header>
    {isOpen && children && <div className="collapsible-stage__content">{children}</div>}
  </section>
}
