import { PanelHeader } from '../../components/panel-header'
import { ManagedResources } from '../projects/project-overview'
import type { LibraryResource } from '../../../contracts/library'
import { DottedDivider } from '../../components/dotted-divider'
import { Button } from '../../components/button'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentConfig } from '../../../contracts/agent-config'
import type { AgentInstallations } from '../../../contracts/agent-discovery'
import type { AppError } from '../../../contracts/app-error'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import { executableAgentIds } from '../../../domain/agent'
import { OperationErrorModal } from '../../components/operation-error-modal'
import type { LatestVersionCheck } from '../../../contracts/agent-version'

export interface AgentsPageProps {
  loadOverview?: (agentId: import('../../../domain/agent').ExecutableAgentId) => Promise<GatewayResult<LibraryResource[]>>
  initialAgentId?: import('../../../domain/agent').ExecutableAgentId
  onEdit?: (agentId: import('../../../domain/agent').ExecutableAgentId, path: string) => void
  config: AgentConfig
  load: () => Promise<GatewayResult<AgentInstallations>>
  checkLatestVersion: (agentId: import('../../../domain/agent').ExecutableAgentId, force?: boolean) => Promise<LatestVersionCheck>
  onRevealConfigRoot: (path: string) => Promise<boolean>
}

export function AgentsPage({ config, load, checkLatestVersion, onRevealConfigRoot, onEdit, initialAgentId, loadOverview }: AgentsPageProps) {
  const { t } = useTranslation()
  const agents = executableAgentIds.filter(id => config.agents[id])
  const [selected, setSelected] = useState(initialAgentId ?? agents[0])
  const [installations, setInstallations] = useState<AgentInstallations>({})
  const [latestVersion, setLatestVersion] = useState<LatestVersionCheck | null>(null)
  const [versionRefresh, setVersionRefresh] = useState<{ agentId: string; count: number } | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [overview, setOverview] = useState<{ agentId: string; resources: LibraryResource[] } | null>(null)
  useEffect(() => {
    let active = true
    void load().then(result => {
      if (!active) return
      if (result.ok) setInstallations(result.value)
      else setError(result.error)
    }).catch(() => { if (active) setError({ code: 'operationFailed', params: {} }) })
    return () => { active = false }
  }, [load])
  useEffect(() => {
    let active = true
    setOverview(null)
    if (!selected || !loadOverview) return
    void loadOverview(selected).then(result => {
      if (!active) return
      if (result.ok) setOverview({ agentId: selected, resources: result.value })
      else setError(result.error)
    }).catch(() => { if (active) setError({ code: 'operationFailed', params: {} }) })
    return () => { active = false }
  }, [selected, loadOverview])
  const refreshLatestVersion = () => {
    // 重试复用 effect 的过期保护。 / Retry shares the effect's stale-result guard.
    setVersionRefresh(value => ({ agentId: selected, count: (value?.count ?? 0) + 1 }))
  }
  useEffect(() => {
    let active = true
    if (!selected) return
    setLatestVersion(null)
    void (versionRefresh?.agentId === selected ? checkLatestVersion(selected, true) : checkLatestVersion(selected)).then((result) => { if (active) setLatestVersion(result) }).catch(() => { if (active) setLatestVersion({ status: 'failed' }) })
    return () => { active = false }
  }, [checkLatestVersion, selected, versionRefresh])
  const info = selected && config.agents[selected]?.info
  const installation = selected ? installations[selected] : undefined
  return <section aria-label={t('agentsPage.title')} className="agents-layout">
    <nav aria-label={t('agentsPage.title')} className="agents-sidebar">
      {agents.map(id => {
        const agent = config.agents[id]!.info
        return <button key={id} type="button" aria-pressed={selected === id} className={`agents-card${selected === id ? ' is-active' : ''}`} onClick={() => { setVersionRefresh(null); setSelected(id) }}><img src={agent.logo} alt="" /><span>{agent.name}</span></button>
      })}
    </nav>
    <section aria-label={t('agentsPage.details')} className="agents-details">
      {info && <><div className="agents-details__root"><span aria-hidden="true" className="agents-details__folder-icon" />{installation?.configRoot ? <button aria-label={t('localFileActions.reveal')} className="agents-details__root-path" onClick={() => void onRevealConfigRoot(installation.configRoot!).then((ok) => { if (!ok) setError({ code: 'operationFailed', params: {} }) }).catch(() => setError({ code: 'operationFailed', params: {} }))} title={t('localFileActions.reveal')} type="button">{installation.configRoot}</button> : <span>—</span>}</div>
        <dl className="agents-details__versions">
          <div><dt>{t('agentsPage.currentVersion')}</dt><dd>{installation?.editions.cli?.version ?? '—'}</dd></div>
          <div><dt>{t('agentsPage.latestVersion')}</dt><dd><button type="button" className="agents-details__refresh" aria-label="Check for updates" title="Check for updates" disabled={!latestVersion} onClick={refreshLatestVersion}><span aria-hidden="true" className={`agents-details__refresh-icon${!latestVersion ? ' is-checking' : ''}`} /></button>{latestVersion?.status === 'available' ? latestVersion.version : latestVersion?.status === 'timeout' ? <button className="agents-details__retry" onClick={refreshLatestVersion}>{t('agentsPage.versionTimeout')}</button> : latestVersion?.status === 'failed' ? <button className="agents-details__retry" onClick={refreshLatestVersion}>{t('agentsPage.versionFailed')}</button> : latestVersion?.status === 'unsupported' || latestVersion?.status === 'notChecked' ? '—' : t('agentsPage.checkingVersion')}</dd></div>
        </dl><DottedDivider />
      </>}
    </section>
    <section aria-label={t('agentsPage.configuration')} className="agents-content">
      <PanelHeader title={t('agentsPage.overviewTitle')} description={t('agentsPage.configurationHint')} actions={<Button className="agents-content__edit" disabled={!installation?.configRoot} onClick={() => selected && installation?.configRoot && onEdit?.(selected, installation.configRoot)}>{t('projects.edit')}</Button>} />
      {info && <div className="agents-content__identity"><img src={info.logo} alt="" /><span>{info.name}</span></div>}
      {overview?.agentId === selected && <ManagedResources nativeInstructions resources={overview.resources} />}
    </section>
    {error && <OperationErrorModal error={error} onClose={() => setError(null)} />}
  </section>
}
