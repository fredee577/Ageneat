import { useTranslation } from 'react-i18next'
import { HoverInfo } from './hover-info'

export function ResourceLockIndicator({ locked, hasProjectLock }: { locked: boolean; hasProjectLock: boolean }) {
  const { t } = useTranslation()
  if (locked) return null
  const label = t(hasProjectLock ? 'projects.resourceNotLockedEdit' : 'projects.resourceNotLockedCreate')
  return <HoverInfo content={<span className="resource-lock-indicator__hint">{label}</span>} direction="top">
    <span className="resource-lock-indicator" role="img" aria-label={label} />
  </HoverInfo>
}
