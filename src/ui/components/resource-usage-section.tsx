import { formatPath } from '../format-path'
import { EmptyValue } from './empty-value'
import type { AgentConfig } from '../../contracts/agent-config'
import type { ResourceUsage, ResourceUsageLocation } from '../../contracts/resource-usage'
import { HoverInfo } from './hover-info'
import { useTranslation } from 'react-i18next'

const linkIcon = new URL('../../../asset/link.svg', import.meta.url).href

export interface ResourceUsageSectionProps {
  resourceId: string
  usage?: ResourceUsage
  agentConfig: AgentConfig
}

export function ResourceUsageSection({ resourceId, usage, agentConfig }: ResourceUsageSectionProps) {
  const { t } = useTranslation()
  const locations = usage?.byResourceId[resourceId] ?? []
  const incomplete = !usage || usage.incomplete
  const renderLocation = (location: ResourceUsageLocation) => {
    const info = location.agentId in agentConfig.agents
      ? agentConfig.agents[location.agentId as keyof typeof agentConfig.agents]?.info : undefined
    const agentName = location.scope === 'shared' ? t('sharedSkills.entry') : info?.name ?? location.agentId
    const isProject = location.scope === 'project'
    const name = isProject ? location.projectName || location.path.split('/').filter(Boolean).at(-1) || location.path : agentName
    return <li key={`${location.scope}:${location.agentId}:${location.path}`} className={isProject ? 'resource-usage__project' : 'resource-usage__agent'}>
      <HoverInfo content={<>{t(isProject ? 'resourceUsage.projectScope' : 'resourceUsage.userScope')}<br />{formatPath(location.path)}</>}>
        <span className="resource-usage__identity" tabIndex={0}>
          {isProject && info?.logo && <img src={info.logo} alt="" />}<span className="resource-usage__name">{name}</span>
        </span>
      </HoverInfo>
      {resourceId.startsWith('skill/') && location.skillMode === 'symlink' && <HoverInfo content={<>{t('resourceUsage.symlink')}{location.target && <><br />{location.target}</>}</>}>
        <span className="resource-usage__link" tabIndex={0} aria-label={t('resourceUsage.symlink')} style={{ maskImage: `url("${linkIcon}")`, WebkitMaskImage: `url("${linkIcon}")` }} />
      </HoverInfo>}
    </li>
  }
  return <section className="resource-usage" aria-label={t('resourceUsage.label')}>
    {(['user', 'project', 'shared'] as const).map(scope => {
      const entries = locations.filter(location => location.scope === scope)
      if (scope === 'shared' && !entries.length) return null
      return <div key={scope} className="resource-usage__row">
        <h3 className="library-detail-label">{t(scope === 'shared' ? 'sharedSkills.entry' : scope === 'user' ? 'resourceUsage.usedByAgent' : 'resourceUsage.usedByProject')}</h3>
        {entries.length ? <ul className={`resource-usage__${scope === 'user' ? 'agents' : 'projects'}`}>{entries.map(renderLocation)}</ul>
          : <p className="resource-usage__empty">{incomplete ? t('resourceUsage.unavailable') : <EmptyValue />}</p>}
      </div>
    })}
    {incomplete && <p className="resource-usage__notice" role="status">{t('resourceUsage.incomplete')}</p>}
  </section>
}
