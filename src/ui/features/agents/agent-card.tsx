import { EmptyValue } from '../../components/empty-value'
import { useEffect, useState } from 'react'
import type { LibraryResource } from '../../../contracts/library'
import type { SavedAgentInstallation } from '../../../contracts/agent-discovery'
import type { UserPluginOverview } from '../../../application/user-plugin'
import type { AgentsPageProps } from './agents-page'
import type { ExecutableAgentId } from '../../../domain/agent'
import { DottedDivider } from '../../components/dotted-divider'
import { useTranslation } from 'react-i18next'

export function AgentCard({ id, name, logo, active, compact = false, installation, resources, plugins, loadOverview, pluginServices, onSelect }: {
  id: ExecutableAgentId; name: string; logo: string; active: boolean; compact?: boolean; installation?: SavedAgentInstallation
  resources?: LibraryResource[]; plugins?: UserPluginOverview
  loadOverview: AgentsPageProps['loadOverview']; pluginServices: AgentsPageProps['pluginServices']; onSelect: () => void
}) {
  const { t } = useTranslation()
  const [cachedResources, setCachedResources] = useState<LibraryResource[] | null>(null)
  const [cachedPlugins, setCachedPlugins] = useState<UserPluginOverview | null>(null)
  useEffect(() => {
    let alive = true
    if (loadOverview) void loadOverview(id).then(result => { if (alive && result.ok) setCachedResources(result.value) }).catch(() => {})
    return () => { alive = false }
  }, [id, loadOverview])
  // Plugin 统计独立于选中状态，切卡不清空或重新读取。 / Plugin counts persist across card selection changes.
  useEffect(() => {
    let alive = true
    const service = pluginServices?.(id)
    if (service?.loadUserPlugins) void service.loadUserPlugins().then(result => { if (alive && result.ok) setCachedPlugins(result.value) }).catch(() => {})
    return () => { alive = false }
  }, [id, pluginServices])
  const entries = resources ?? cachedResources
  const pluginData = plugins ?? cachedPlugins
  const tokens = entries?.filter(resource => resource.kind === 'instruction').reduce((sum, resource) => sum + resource.estimatedTokens, 0)
  const skills = entries?.filter(resource => resource.kind === 'skill').length
  const total = pluginData?.plugins.length
  const enabled = pluginData?.plugins.filter(plugin => plugin.enabled === true).length
  return <button type="button" aria-pressed={active} aria-label={name} title={compact ? name : undefined} className={`agents-card${compact ? ' is-compact' : ''}${active ? ' is-active' : ''}`} onClick={onSelect}>
    <span className="agents-card__heading"><img data-monochrome={id === 'codex' || undefined} src={logo} alt="" /><span className="agents-card__name" aria-hidden={compact}>{name}</span><span className="agents-card__editions" aria-hidden={compact}>{installation?.editions.cli?.installed && <span>{t('technicalLabels.cli')}</span>}{installation?.editions.desktop?.installed && <span>{t('technicalLabels.desktop')}</span>}</span></span>
    <span className="agents-card__body" aria-hidden={compact}><DottedDivider />
    <span className="agents-card__metrics">
      <span><span className="agents-card__label">✦ {t('agentCard.instruction')}</span><span>{tokens === undefined ? <EmptyValue /> : tokens === 0 ? '× 0' : `${tokens.toLocaleString()} ${t('agentCard.tokens')}`}</span></span>
      <span><span className="agents-card__label">✦ {t('agentCard.skill')}</span><span>{skills === undefined ? <EmptyValue /> : `× ${skills}`}</span></span>
      <span><span className="agents-card__label">✦ {t('agentCard.plugin')}</span><span>{total === undefined ? <EmptyValue /> : total === 0 ? '× 0' : <><span className="agents-card__enabled">{enabled}</span> / {total}</>}</span></span>
    </span></span>
  </button>
}
