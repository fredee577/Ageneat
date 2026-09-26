import { useTranslation } from 'react-i18next'
import { HoverInfo } from './hover-info'

export function ProjectManagementIndicator({ managed }: { managed: boolean }) {
  const { t } = useTranslation()
  const label = t(managed ? 'projects.managed' : 'projects.unmanaged')
  return <HoverInfo content={label} direction="top">
    <span className={`project-management-indicator${managed ? ' is-managed' : ''}`} role="img" aria-label={label} />
  </HoverInfo>
}
