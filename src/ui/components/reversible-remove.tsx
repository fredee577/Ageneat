import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export function ReversibleRemove({ removed, onToggle, disabled = false, name, children }: {
  removed: boolean; onToggle: () => void; disabled?: boolean; name: string; children: ReactNode
}) {
  const { t } = useTranslation()
  if (removed) return <button type="button" className="reversible-remove is-removed" disabled={disabled} onClick={onToggle} aria-label={t('reversibleRemove.restore', { name })} aria-pressed={true}>
    <span className="reversible-remove__button" aria-hidden="true" />
    <span className="reversible-remove__label">{children}</span>
  </button>
  return <span className={`reversible-remove${removed ? ' is-removed' : ''}`}>
    <button type="button" className="reversible-remove__button" disabled={disabled} onClick={onToggle} aria-label={t('reversibleRemove.remove', { name })} aria-pressed={removed}></button>
    <span className="reversible-remove__label">{children}</span>
  </span>
}
