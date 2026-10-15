import type { ReactNode } from 'react'

export function ReversibleRemove({ removed, onToggle, disabled = false, name, children }: {
  removed: boolean; onToggle: () => void; disabled?: boolean; name: string; children: ReactNode
}) {
  return <span className={`reversible-remove${removed ? ' is-removed' : ''}`}>
    <button type="button" className="reversible-remove__button" disabled={disabled} onClick={onToggle} aria-label={`${removed ? 'Restore' : 'Remove'} ${name}`} aria-pressed={removed}>{removed ? '+' : '−'}</button>
    <span className="reversible-remove__label">{children}</span>
  </span>
}
