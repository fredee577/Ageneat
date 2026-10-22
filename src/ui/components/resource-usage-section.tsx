import type { AgentConfig } from '../../contracts/agent-config'
import type { ResourceUsage, ResourceUsageLocation } from '../../contracts/resource-usage'
import { HoverInfo } from './hover-info'

const linkIcon = new URL('../../../asset/link.svg', import.meta.url).href

export interface ResourceUsageSectionProps {
  resourceId: string
  usage?: ResourceUsage
  agentConfig: AgentConfig
}

export function ResourceUsageSection({ resourceId, usage, agentConfig }: ResourceUsageSectionProps) {
  const locations = usage?.byResourceId[resourceId] ?? []
  const incomplete = !usage || usage.incomplete
  const renderLocation = (location: ResourceUsageLocation) => {
    const info = location.agentId in agentConfig.agents
      ? agentConfig.agents[location.agentId as keyof typeof agentConfig.agents]?.info : undefined
    const agentName = info?.name ?? location.agentId
    const isProject = location.scope === 'project'
    const name = isProject ? location.projectName || location.path.split('/').filter(Boolean).at(-1) || location.path : agentName
    return <li key={`${location.scope}:${location.agentId}:${location.path}`} className={isProject ? 'resource-usage__project' : 'resource-usage__agent'}>
      <HoverInfo content={<>{isProject ? 'Project scope' : 'User scope'}<br />{location.path}</>}>
        <span className="resource-usage__identity" tabIndex={0}>
          {isProject && info?.logo && <img src={info.logo} alt="" />}<span className="resource-usage__name">{name}</span>
        </span>
      </HoverInfo>
      {resourceId.startsWith('skill/') && location.skillMode === 'symlink' && <HoverInfo content={<>Symlink{location.target && <><br />{location.target}</>}</>}>
        <span className="resource-usage__link" tabIndex={0} aria-label="Symlink" style={{ maskImage: `url("${linkIcon}")`, WebkitMaskImage: `url("${linkIcon}")` }} />
      </HoverInfo>}
    </li>
  }
  return <section className="resource-usage" aria-label="Resource usage">
    {(['user', 'project'] as const).map(scope => {
      const entries = locations.filter(location => location.scope === scope)
      return <div key={scope} className="resource-usage__row">
        <h3>{scope === 'user' ? 'Used by agent' : 'Used by project'}</h3>
        {entries.length ? <ul className={`resource-usage__${scope === 'user' ? 'agents' : 'projects'}`}>{entries.map(renderLocation)}</ul>
          : <p className="resource-usage__empty">{incomplete ? 'Unavailable' : '–'}</p>}
      </div>
    })}
    {incomplete && <p className="resource-usage__notice" role="status">Usage data incomplete.</p>}
  </section>
}
