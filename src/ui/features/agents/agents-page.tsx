import { ExternalDomainLink } from '../../components/external-domain-link'
import { openExternalUrl } from '../../open-external-url'
import { formatPath } from '../../format-path'
import { EmptyValue } from '../../components/empty-value'
import { AgentApiOverview } from './agent-api-overview'
import { sharedSkillNotification } from '../../../application/shared-skill-notification'
import { SharedSkillsPanels } from '../shared-skills/shared-skills-panels'
import { AgentSettings } from './agent-settings'
import { ResourcePreviewScopeContext } from '../../components/resource-preview-card'
import { AgentCard } from './agent-card'
import { UserPluginOverview } from './user-plugin-overview'
import { CliLaunchModal } from '../agent-discovery/cli-launch-modal'
import { createCliLaunchWarning } from '../../../application/find-installed-agents'
import { PanelHeader } from '../../components/panel-header'
import { ManagedResources } from '../../components/configuration-overview'
import { useResourceAutoImport } from '../../components/use-resource-auto-import'
import type { LibraryResource } from '../../../contracts/library'
import { DottedDivider } from '../../components/dotted-divider'
import { Button } from '../../components/button'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentConfig } from '../../../contracts/agent-config'
import type { AgentInstallations } from '../../../contracts/agent-discovery'
import type { AppError } from '../../../contracts/app-error'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import { executableAgentIds } from '../../../domain/agent'
import { OperationErrorModal } from '../../components/operation-error-modal'
import type { LatestVersionCheck } from '../../../contracts/agent-version'

export interface AgentsPageProps {
  apiSettings?: import('../../../application/agent-api-settings').AgentApiSettingsServices
  apiKeyImport?: import('../../../application/api-key-import').ApiKeyImportServices
  activeAgentIds?: import('../../../domain/agent').ExecutableAgentId[]
  refreshAgents?: () => Promise<GatewayResult<AgentInstallations>>
  discoveryBusy?: boolean
  discoveryError?: AppError | null
  navigationGuardRef?: import('react').RefObject<((navigate: () => void) => void) | null>
  pinSettings?: import('../../../application/library-browser').LibraryPinSettings
  maintenance?: ReturnType<typeof import('../../../application/project-resource-maintenance').createProjectResourceMaintenance>
  autoImport?: import('../../../application/project-auto-import').ProjectAutoImportServices
  autoImportEnabled?: boolean
  sharedSkills?: import('../../../application/shared-skills').SharedSkillsServices
  defaultSkillMode?: import('../../../contracts/project-write').SkillWriteMode
  pluginServices?: (agentId: import('../../../domain/agent').ExecutableAgentId) => Partial<import('../../../application/user-plugin').UserPluginServices> & { quickSettings?: import('../../../application/agent-settings').AgentSettingsServices }
  checkLaunchCommand?: (agentId: import('../../../domain/agent').ExecutableAgentId, version: string | null, force?: boolean) => Promise<import('../../../application/check-agent-launch').LaunchCommandCheck>
  loadOverview?: (agentId: import('../../../domain/agent').ExecutableAgentId) => Promise<GatewayResult<LibraryResource[]>>
  initialAgentId?: import('../../../domain/agent').ExecutableAgentId
  onSelectedAgentChange?: (agentId: import('../../../domain/agent').ExecutableAgentId) => void
  onEdit?: (agentId: import('../../../domain/agent').ExecutableAgentId, path: string) => void
  config: AgentConfig
  load: () => Promise<GatewayResult<AgentInstallations>>
  checkLatestVersion: (agentId: import('../../../domain/agent').ExecutableAgentId, force?: boolean) => Promise<LatestVersionCheck>
  onRevealConfigRoot: (path: string) => Promise<boolean>
  backupDirectory: string | null
  onOpenBackupDirectory: (path: string) => Promise<GatewayResult<void>>
}

export function insertAgentCard(visible: readonly string[], saved: readonly string[], source: string, target: string, after: boolean): string[] {
  if (source === target || !visible.includes(source) || !visible.includes(target)) return [...saved]
  const next = visible.filter(id => id !== source)
  next.splice(next.indexOf(target) + (after ? 1 : 0), 0, source)
  return [...next, ...saved.filter(id => !next.includes(id))]
}

export function AgentsPage({ apiSettings, apiKeyImport, activeAgentIds, refreshAgents, discoveryBusy = false, discoveryError, navigationGuardRef, pinSettings, autoImport, maintenance, autoImportEnabled = false, sharedSkills, defaultSkillMode, pluginServices, checkLaunchCommand, config, load, checkLatestVersion, onRevealConfigRoot, backupDirectory, onOpenBackupDirectory, onEdit, initialAgentId, onSelectedAgentChange, loadOverview }: AgentsPageProps) {
  const { t } = useTranslation()
  const [showDiscoveryError, setShowDiscoveryError] = useState(false)
  useEffect(() => {
    setShowDiscoveryError(Boolean(discoveryError) && !discoveryBusy)
    if (!discoveryError || discoveryBusy) return
    const timer = setTimeout(() => setShowDiscoveryError(false), 3000)
    return () => clearTimeout(timer)
  }, [discoveryError, discoveryBusy])
  const [sidebar, setSidebar] = useState<{ compact: boolean; order: string[] }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('ageneat.agentsSidebar') ?? '{}')
      return { compact: saved?.compact === true, order: Array.isArray(saved?.order) ? saved.order.filter((id: unknown) => typeof id === 'string') : [] }
    } catch { return { compact: false, order: [] } }
  })
  useEffect(() => { try { localStorage.setItem('ageneat.agentsSidebar', JSON.stringify(sidebar)) } catch { /* 存储失败不影响界面。 / Keep the UI usable without storage. */ } }, [sidebar])
  const dragPointer = useRef<{ id: string; x: number; y: number; active: boolean; target: { id: string; after: boolean } | null } | null>(null)
  const suppressClick = useRef(false)
  const [dragged, setDragged] = useState<string | null>(null)
  const [insertion, setInsertion] = useState<{ id: string; after: boolean } | null>(null)
  const agents = executableAgentIds.filter(id => config.agents[id] && (!activeAgentIds || activeAgentIds.includes(id))).sort((a, b) => {
    const rank = (id: string) => { const index = sidebar.order.indexOf(id); return index < 0 ? sidebar.order.length + executableAgentIds.indexOf(id as typeof executableAgentIds[number]) : index }
    return rank(a) - rank(b)
  })
  const [selected, setSelected] = useState(initialAgentId ?? agents[0] ?? executableAgentIds[0])
  const selectedAvailable = agents.includes(selected)
  useEffect(() => { if (selectedAvailable) onSelectedAgentChange?.(selected) }, [selected, selectedAvailable, onSelectedAgentChange])
  useEffect(() => { if (!selectedAvailable && agents[0]) setSelected(agents[0]) }, [selectedAvailable, agents.join(',')])
  const plugins = useMemo(() => selectedAvailable ? pluginServices?.(selected) : undefined, [pluginServices, selected, selectedAvailable])
  // 卡片与详情共享本次页面生命周期的读取，重新进入页面时重新加载。 / Cards and details share reads until the page is remounted.
  const overviewRequests = useMemo(() => new Map<string, Promise<GatewayResult<LibraryResource[]>>>(), [])
  const maintainedOverviews = useMemo(() => new Set<string>(), [])
  const loadCachedOverview = useMemo(() => {
    const requests = overviewRequests
    requests.clear(); maintainedOverviews.clear()
    return loadOverview ? (id: import('../../../domain/agent').ExecutableAgentId) => {
      let request = requests.get(id)
      if (!request) { request = loadOverview(id); requests.set(id, request) }
      return request
    } : undefined
  }, [loadOverview, overviewRequests, load])
  const [installations, setInstallations] = useState<AgentInstallations>({})
  const [latestVersion, setLatestVersion] = useState<LatestVersionCheck | null>(null)
  const [versionRefresh, setVersionRefresh] = useState<{ agentId: string; count: number } | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [overview, setOverview] = useState<{ agentId: string; resources: LibraryResource[] } | null>(null)
  const [launchCheck, setLaunchCheck] = useState<{ agentId: string; result: import('../../../application/check-agent-launch').LaunchCommandCheck } | null>(null)
  const [repairOpen, setRepairOpen] = useState(false)
  const [launchRefresh, setLaunchRefresh] = useState<{ agentId: string; count: number } | null>(null)
  const [installationsReady, setInstallationsReady] = useState(false)
  const [cardPlugins, setCardPlugins] = useState<Record<string, import('../../../application/user-plugin').UserPluginOverview>>({})
  const [sharedActive, setSharedActive] = useState(false)
  const [mcpRevision, setMcpRevision] = useState(0)
  const [maintenanceRound, setMaintenanceRound] = useState(0)
  const importView = useResourceAutoImport(selectedAvailable && !sharedActive ? autoImport : undefined, autoImportEnabled, selected, maintenanceRound)
  const [sharedCount, setSharedCount] = useState<number | null>(null)
  const notification = sharedSkills ? sharedSkillNotification(sharedSkills) : undefined
  const [sharedUnread, setSharedUnread] = useState(notification?.unread ?? false)
  const sharedViewing = useRef(sharedActive)
  sharedViewing.current = sharedActive
  const updateSharedCount = useCallback((count: number | null, acknowledged = false) => {
    setSharedCount(count)
    if (sharedSkills) setSharedUnread(sharedSkillNotification(sharedSkills).observe(count, acknowledged || sharedViewing.current))
  }, [sharedSkills])
  const onPluginsChange = useCallback((data: import('../../../application/user-plugin').UserPluginOverview) => setCardPlugins(current => ({ ...current, [selected]: data })), [selected])
  const currentCliVersion = installations[selected]?.editions.cli?.version ?? null
  const refreshLaunchCommand = () => setLaunchRefresh(value => ({ agentId: selected, count: (value?.count ?? 0) + 1 }))
  useEffect(() => {
    let active = true
    setInstallationsReady(false)
    void load().then(result => {
      if (!active) return
      if (result.ok) setInstallations(result.value)
      else setError(result.error)
    }).catch(() => { if (active) setError({ code: 'operationFailed', params: {} }) }).finally(() => { if (active) setInstallationsReady(true) })
    return () => { active = false }
  }, [load])
  useEffect(() => {
    let active = true
    if (!selectedAvailable || sharedActive || !loadCachedOverview) return
    void (async () => {
      const result = await maintenance?.run('', selected)
      if (result && !result.ok && active) setError(result.error)
      const maintainedKey = JSON.stringify([selected, maintenanceRound])
      if (!maintainedOverviews.has(maintainedKey)) { overviewRequests.delete(selected); maintainedOverviews.add(maintainedKey) }
      return loadCachedOverview(selected)
    })().then(result => {
      if (!active) return
      if (result.ok) setOverview({ agentId: selected, resources: result.value })
      else setError(result.error)
    }).catch(() => { if (active) setError({ code: 'operationFailed', params: {} }) })
    return () => { active = false }
  }, [selected, selectedAvailable, sharedActive, loadCachedOverview, maintenance, maintenanceRound, mcpRevision])
  useEffect(() => {
    let active = true
    setLaunchCheck(null)
    setRepairOpen(false)
    if (!selectedAvailable || !checkLaunchCommand || !installationsReady) return
    void checkLaunchCommand(selected, currentCliVersion, launchRefresh?.agentId === selected).then(result => {
      if (active) setLaunchCheck({ agentId: selected, result })
    }).catch(() => { if (active) setLaunchCheck({ agentId: selected, result: { command: selected, commandPath: null, status: 'executionFailed' } }) })
    return () => { active = false }
  }, [selected, selectedAvailable, checkLaunchCommand, launchRefresh, currentCliVersion, installationsReady])
  const refreshLatestVersion = () => {
    // 重试复用 effect 的过期保护。 / Retry shares the effect's stale-result guard.
    setVersionRefresh(value => ({ agentId: selected, count: (value?.count ?? 0) + 1 }))
  }
  useEffect(() => {
    let active = true
    if (!selectedAvailable) return
    setLatestVersion(null)
    void (versionRefresh?.agentId === selected ? checkLatestVersion(selected, true) : checkLatestVersion(selected)).then((result) => { if (active) setLatestVersion(result) }).catch(() => { if (active) setLatestVersion({ status: 'failed' }) })
    return () => { active = false }
  }, [checkLatestVersion, selected, selectedAvailable, versionRefresh])
  const info = selectedAvailable && config.agents[selected]?.info
  const installation = selected ? installations[selected] : undefined
  const launch = launchCheck?.agentId === selected ? launchCheck.result : null
  return <section aria-label={t('agentsPage.title')} className={`agents-layout${sidebar.compact ? ' is-compact' : ''}`}>
    <nav aria-label={t('agentsPage.title')} className="agents-sidebar">
      {agents.map(id => {
        const agent = config.agents[id]!.info
        return <div key={id} className={`agents-card-slot${dragged === id ? ' is-dragging' : ''}${insertion?.id === id && dragged !== id ? (insertion.after ? ' insert-after' : ' insert-before') : ''}`} data-agent-id={id}
          onDragStart={event => event.preventDefault()}
          onPointerDown={event => {
            if (event.button !== 0) return
            dragPointer.current = { id, x: event.clientX, y: event.clientY, active: false, target: null }
          }}
          onPointerMove={event => {
            const drag = dragPointer.current
            if (!drag || drag.id !== id) return
            if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return
            if (!drag.active) { drag.active = true; event.currentTarget.setPointerCapture(event.pointerId); setDragged(id) }
            event.preventDefault()
            const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-agent-id]')
            if (!target || target.parentElement !== event.currentTarget.parentElement) { drag.target = null; setInsertion(null); return }
            const bounds = target.getBoundingClientRect()
            drag.target = { id: target.dataset.agentId!, after: event.clientY > bounds.top + bounds.height / 2 }
            setInsertion(drag.target)
            const sidebarBounds = target.parentElement!.getBoundingClientRect()
            if (event.clientY < sidebarBounds.top + 24) target.parentElement!.scrollTop -= 10
            else if (event.clientY > sidebarBounds.bottom - 24) target.parentElement!.scrollTop += 10
          }}
          onPointerUp={event => {
            const drag = dragPointer.current
            if (!drag || drag.id !== id) return
            if (drag.active) {
              suppressClick.current = true
              if (drag.target && drag.target.id !== id) {
                const target = drag.target
                setSidebar(current => ({ ...current, order: insertAgentCard(agents, current.order, id, target.id, target.after) }))
              }
              if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
              setTimeout(() => { suppressClick.current = false }, 0)
            }
            dragPointer.current = null; setDragged(null); setInsertion(null)
          }}
          onPointerCancel={() => { dragPointer.current = null; setDragged(null); setInsertion(null) }}
          onLostPointerCapture={() => { dragPointer.current = null; setDragged(null); setInsertion(null) }}
          onClickCapture={event => { if (suppressClick.current) { event.preventDefault(); event.stopPropagation() } }}
          onKeyDown={event => {
            if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
            event.preventDefault()
            const next = [...agents]; const index = next.indexOf(id); const target = index + (event.key === 'ArrowUp' ? -1 : 1)
            if (target < 0 || target >= next.length) return
            ;[next[index], next[target]] = [next[target], next[index]]
            setSidebar(current => ({ ...current, order: [...next, ...current.order.filter(value => !next.includes(value as typeof id))] }))
          }}><AgentCard compact={sidebar.compact} key={`${id}:${JSON.stringify(installations[id])}`} id={id} name={agent.name} logo={agent.logo} active={!sharedActive && selected === id} installation={installations[id]} resources={overview?.agentId === id ? overview.resources : undefined} plugins={cardPlugins[id]} loadOverview={loadCachedOverview} pluginServices={pluginServices} onSelect={() => { setSharedActive(false); setVersionRefresh(null); setLaunchRefresh(null); setSelected(id) }} /></div>
      })}
      {refreshAgents && <button type="button" className="agents-details__refresh agents-sidebar__refresh" aria-label={t('agentsPage.refreshDetection')} title={t('agentsPage.refreshDetection')} disabled={discoveryBusy} aria-busy={discoveryBusy} onClick={() => {
        const refresh = () => { maintenance?.reset(); overviewRequests.clear(); setMaintenanceRound(value => value + 1); void refreshAgents() }
        if (navigationGuardRef?.current) navigationGuardRef.current(refresh)
        else refresh()
      }}><span aria-hidden="true" className={`agents-details__refresh-icon${discoveryBusy ? ' is-checking' : ''}`} /></button>}
      {showDiscoveryError && <span className="agents-sidebar__discovery-error" role="status">{t('agentsPage.discoveryFailed')}</span>}
      <div className="agents-sidebar__footer"><button type="button" className="agents-sidebar__layout-toggle" aria-label={t(sidebar.compact ? 'agentsPage.expandCards' : 'agentsPage.compactCards')} title={t(sidebar.compact ? 'agentsPage.expandCards' : 'agentsPage.compactCards')} aria-pressed={sidebar.compact} onClick={() => setSidebar(current => ({ ...current, compact: !current.compact }))}><span aria-hidden="true" /></button>
      {sharedSkills && <button aria-label={t('sharedSkills.navigationEntry')} title={sidebar.compact ? t('sharedSkills.navigationEntry') : undefined} className={`agents-shared-entry${sharedActive ? ' is-active' : ''}`} aria-pressed={sharedActive} onClick={() => { notification?.acknowledge(); setSharedUnread(false); setSharedActive(true) }}><span className="agents-shared-entry__icon" aria-hidden="true" /><span>{t('sharedSkills.navigationEntry')}</span><span className="agents-shared-entry__status">{sharedUnread && <span className="agents-shared-entry__new" role="img" aria-label={t('sharedSkills.newSkillsDetected')} />}<span>{sharedCount === null ? <EmptyValue /> : `× ${sharedCount}`}</span></span></button>}
      </div>
    </nav>
    {sharedSkills && <SharedSkillsPanels navigationGuardRef={navigationGuardRef} pinSettings={pinSettings} autoImport={autoImport} maintenance={maintenance} maintenanceRound={maintenanceRound} autoImportEnabled={autoImportEnabled} services={sharedSkills} active={sharedActive} onCount={updateSharedCount} defaultMode={defaultSkillMode} />}
    {!sharedActive && !selectedAvailable && <section className="agents-details" role="status">{t(discoveryBusy ? 'agentsPage.detecting' : 'agentsPage.noneDetected')}</section>}
    {!sharedActive && selectedAvailable && <>
    <section aria-label={t('agentsPage.details')} className="agents-details">
      {info && <><div className="agents-details__root"><span aria-hidden="true" className="agents-details__folder-icon" />{installation?.configRoot ? <button aria-label={t('localFileActions.reveal')} className="agents-details__root-path" onClick={() => void onRevealConfigRoot(installation.configRoot!).then((ok) => { if (!ok) setError({ code: 'operationFailed', params: {} }) }).catch(() => setError({ code: 'operationFailed', params: {} }))} title={t('localFileActions.reveal')} type="button">{formatPath(installation.configRoot)}</button> : <span><EmptyValue /></span>}</div>
        <dl className="agents-details__versions">
          <div><dt>{t('agentsPage.currentVersion')}</dt><dd>{installation?.editions.cli?.version ?? <EmptyValue />}</dd></div>
          <div><dt>{t('agentsPage.latestVersion')}</dt><dd><button type="button" className="agents-details__refresh" aria-label={t('agentsPage.checkForUpdates')} title={t('agentsPage.checkForUpdates')} disabled={!latestVersion} onClick={refreshLatestVersion}><span aria-hidden="true" className={`agents-details__refresh-icon${!latestVersion ? ' is-checking' : ''}`} /></button>{latestVersion?.status === 'available' ? latestVersion.version : latestVersion?.status === 'timeout' ? <button className="agents-details__retry" onClick={refreshLatestVersion}>{t('agentsPage.versionTimeout')}</button> : latestVersion?.status === 'failed' ? <button className="agents-details__retry" onClick={refreshLatestVersion}>{t('agentsPage.versionFailed')}</button> : latestVersion?.status === 'unsupported' || latestVersion?.status === 'notChecked' ? <EmptyValue /> : t('agentsPage.checkingVersion')}</dd></div>
        </dl>
        {checkLaunchCommand && <div className="agents-details__launch" aria-live="polite" aria-busy={!launch}>
          <span className="agents-details__launch-label">{t('agentsPage.launchCommand')}</span>
          <span title={formatPath(launch?.commandPath) || undefined}>{launch?.command === '-' ? <EmptyValue /> : launch?.command ?? installation?.editions.cli?.launch?.command ?? selected}</span>
          {launch && launch.status !== 'available' && launch.status !== 'unsupported' && <button type="button" className="agents-details__repair" onClick={() => setRepairOpen(true)}>{t('agentsPage.repairCommand')}</button>}
          <button type="button" aria-label={`${t('agentsPage.recheckCommand')}: ${t(`agentsPage.launchStatus.${launch?.status ?? 'checking'}`)}`} title={t('agentsPage.recheckCommand')} disabled={!launch || launch.status === 'unsupported'} onClick={refreshLaunchCommand} className={`agents-details__launch-status${launch?.status === 'available' ? ' is-available' : launch && launch.status !== 'unsupported' ? ' is-error' : ''}`}>{launch?.status === 'available' ? <span aria-hidden="true" className="agents-details__launch-check" /> : t(`agentsPage.launchStatus.${launch?.status ?? 'checking'}`)}</button>
        </div>}
        <DottedDivider />
      </>}
      <div className="agents-details__backups">
        <span>{t('agentsPage.backupFiles')}</span>
        <button className="agents-details__backup-path" disabled={!backupDirectory} onClick={() => {
          if (!backupDirectory) return
          void onOpenBackupDirectory(backupDirectory).then(result => { if (!result.ok) setError(result.error) }).catch(() => setError({ code: 'operationFailed', params: {} }))
        }} title={formatPath(backupDirectory) || undefined} type="button">{backupDirectory == null ? <EmptyValue /> : formatPath(backupDirectory)}</button>
      </div>
      {plugins?.quickSettings && <><DottedDivider /><AgentSettings key={selected} services={plugins.quickSettings} /></>}
      {Boolean(config.agents[selected]?.links?.length) && <><DottedDivider /><section className="agents-settings agents-links" aria-label={t('agentLinks.title')}>
        <h2>{t('agentLinks.title')}</h2>
        {config.agents[selected]!.links!.map(link => <div key={link.id} className="agents-links__row">
          <span className="agents-links__label">{t(`agentLinks.${link.id}`)}</span>
          <ExternalDomainLink className="external-domain-link--truncate" url={link.url} label={link.url.replace(/^https:\/\//u, '').replace(/\/$/u, '')} onOpen={url => {
            void openExternalUrl(url).then(ok => { if (!ok) setError({ code: 'operationFailed', params: {} }) }).catch(() => setError({ code: 'operationFailed', params: {} }))
          }} />
        </div>)}
      </section></>}

    </section>
    <section aria-label={t('agentsPage.configuration')} className="agents-content"><ResourcePreviewScopeContext.Provider value={{ agentId: selected, scope: 'user', projectPath: '' }}>
      <PanelHeader title={t('agentsPage.overviewTitle')} description={t('agentsPage.configurationHint')} actions={<Button className="agents-content__edit" disabled={!installation?.configRoot} onClick={() => selected && installation?.configRoot && onEdit?.(selected, installation.configRoot)}>{t('projects.edit')}</Button>} />
      {info && <div className="agents-content__identity"><img src={info.logo} alt="" /><span>{info.name}</span></div>}
      {apiSettings?.setup(selected) && info && <AgentApiOverview key={selected} agentId={selected} agent={info} services={apiSettings} apiKeyImport={apiKeyImport} />}
      {(overview?.agentId === selected || plugins?.loadUserPlugins || importView) && <ManagedResources onMcpSaved={() => {
        overviewRequests.delete(selected)
        setMcpRevision(value => value + 1)
      }} autoImports={importView} showLockIndicators hasProjectLock onInstructionSaved={resource => setOverview(current => {
        if (!current) return current
        const resources = current.resources.map(item => item.id === resource.id ? resource : item)
        overviewRequests.set(selected, Promise.resolve({ ok: true, value: resources }))
        return { ...current, resources }
      })} nativeInstructions resources={overview?.agentId === selected ? overview.resources : []} pluginContent={plugins?.loadUserPlugins && plugins.setUserPluginEnabled ? <UserPluginOverview key={selected} onChange={onPluginsChange} services={plugins as import('../../../application/user-plugin').UserPluginServices} /> : undefined} />}
    </ResourcePreviewScopeContext.Provider></section>
    </>}
    {checkLaunchCommand && repairOpen && launch && launch.status !== 'unsupported' && <CliLaunchModal warnings={[createCliLaunchWarning(selected, { ...launch, status: launch.status }, installation?.editions.cli?.executablePath ?? null)]} onClose={() => setRepairOpen(false)} onRecheck={() => { setRepairOpen(false); refreshLaunchCommand() }} />}
    {error && <OperationErrorModal error={error} onClose={() => setError(null)} />}
  </section>
}
