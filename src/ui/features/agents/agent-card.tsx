import { useEffect, useState } from 'react'
import type { LibraryResource } from '../../../contracts/library'
import type { SavedAgentInstallation } from '../../../contracts/agent-discovery'
import type { UserPluginOverview } from '../../../application/user-plugin'
import type { AgentsPageProps } from './agents-page'
import type { ExecutableAgentId } from '../../../domain/agent'
import { DottedDivider } from '../../components/dotted-divider'

export function AgentCard({ id, name, logo, active, installation, resources, plugins, loadOverview, pluginServices, onSelect }: {
  id: ExecutableAgentId; name: string; logo: string; active: boolean; installation?: SavedAgentInstallation
  resources?: LibraryResource[]; plugins?: UserPluginOverview
  loadOverview: AgentsPageProps['loadOverview']; pluginServices: AgentsPageProps['pluginServices']; onSelect: () => void
}) {
  const [cachedResources, setCachedResources] = useState<LibraryResource[] | null>(null)
  const [cachedPlugins, setCachedPlugins] = useState<UserPluginOverview | null>(null)
  useEffect(() => {
    if (active) return
    let alive = true
    const refresh = () => {
      if (loadOverview) void loadOverview(id).then(result => { if (alive) setCachedResources(result.ok ? result.value : null) }).catch(() => { if (alive) setCachedResources(null) })
      const service = pluginServices?.(id)
      if (service?.loadUserPlugins) void service.loadUserPlugins().then(result => { if (alive) setCachedPlugins(result.ok ? result.value : null) }).catch(() => { if (alive) setCachedPlugins(null) })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => { alive = false; window.removeEventListener('focus', refresh) }
  }, [id, active, loadOverview, pluginServices])
  const entries = active ? resources : cachedResources
  const pluginData = active ? plugins : cachedPlugins
  const tokens = entries?.filter(resource => resource.kind === 'instruction').reduce((sum, resource) => sum + resource.estimatedTokens, 0)
  const skills = entries?.filter(resource => resource.kind === 'skill').length
  const total = pluginData?.plugins.length
  const enabled = pluginData?.plugins.filter(plugin => plugin.enabled === true).length
  return <button type="button" aria-pressed={active} className={`agents-card${active ? ' is-active' : ''}`} onClick={onSelect}>
    <span className="agents-card__heading"><img data-monochrome={id === 'codex' || undefined} src={logo} alt="" /><span className="agents-card__name">{name}</span><span className="agents-card__editions">{installation?.editions.cli?.installed && <span>CLI</span>}{installation?.editions.desktop?.installed && <span>Desktop</span>}</span></span>
    <DottedDivider />
    <span className="agents-card__metrics">
      <span><span className="agents-card__label">✦ instruction</span><span>{tokens === undefined ? '—' : tokens === 0 ? '× 0' : `${tokens.toLocaleString()} tokens`}</span></span>
      <span><span className="agents-card__label">✦ skill</span><span>{skills === undefined ? '—' : `× ${skills}`}</span></span>
      <span><span className="agents-card__label">✦ plugin</span><span>{total === undefined ? '—' : total === 0 ? '× 0' : <><span className="agents-card__enabled">{enabled}</span> / {total}</>}</span></span>
    </span>
  </button>
}
