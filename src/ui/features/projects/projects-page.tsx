import { formatPath } from '../../format-path'
import { EmptyValue } from '../../components/empty-value'
import { filterProjectsByTimeRange } from '../../../application/project-time-range'
import { defaultPreferences, type Preferences } from '../../../contracts/preferences'
import { ProjectRowMenu } from './project-row-menu'
import { PanelHeader } from '../../components/panel-header'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectDiscoveryResult, ProjectDiscoveryServices, ProjectListItem } from '../../../contracts/project-discovery'
import { Button } from '../../components/button'
import { AgentPickerMini } from '../../components/agent-picker-mini'
import { Checkbox, Radio } from '../../components/form-controls'
import { ListContainer } from '../../components/list-container'
import { ProjectManagementIndicator } from '../../components/project-management-indicator'
import { StatusToast, useStatusToast } from '../../components/status-toast'
import { ActionDialog } from '../../components/action-dialog'
import type { ProjectSessionResult, ProjectSessionServices } from '../../../contracts/project-session'
import { ProjectSessions } from './project-sessions'
import { ProjectOverview } from './project-overview'
import type { ProjectLibraryServices } from '../../../application/project-library'
import type { ProjectUiState } from '../../../contracts/ui-state'
import { formatRelativeTime } from '../../formatters/locale'

const allIcon = new URL('../../../../asset/agentlogo/all.svg', import.meta.url).href
const agentIcons: Record<string, string> = {
  claude: new URL('../../../../asset/agentlogo/claude.svg', import.meta.url).href,
  codex: new URL('../../../../asset/agentlogo/openai.svg', import.meta.url).href,
  piAgent: new URL('../../../../asset/agentlogo/pi.svg', import.meta.url).href,
  hermesAgent: new URL('../../../../asset/agentlogo/hermes.svg', import.meta.url).href,
}
const collapseIcon = new URL('../../../../asset/chevron-down.svg', import.meta.url).href
const ghostIcon = new URL('../../../../asset/ghost.svg', import.meta.url).href
const folderIcon = new URL('../../../../asset/folder-open.svg', import.meta.url).href
const plusIcon = new URL('../../../../asset/plus.svg', import.meta.url).href
const refreshIcon = new URL('../../../../asset/rotate-cw.svg', import.meta.url).href
const clockIcon = new URL('../../../../asset/clock.svg', import.meta.url).href
const filterIcon = new URL('../../../../asset/funnel-plus.svg', import.meta.url).href
const trashIcon = new URL('../../../../asset/trash.svg', import.meta.url).href
const mask = (src: string) => ({ maskImage: `url(${JSON.stringify(src)})`, WebkitMaskImage: `url(${JSON.stringify(src)})` })

type ClearDialog = { project: ProjectListItem; recordsOnly: boolean }
type ClearFailures = { project: ProjectListItem; paths: string[]; generic: boolean }

function localDate(value?: number) {
  if (!value || !Number.isFinite(value)) return <EmptyValue />
  const date = new Date(value)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function selectedVisibleProjectId(projects: readonly ProjectListItem[], filter: ProjectUiState['agentFilter'], selectedProjectId: string | null, hidden: readonly string[] = []): string | null {
  const visible = projects.filter((project) => !hidden.includes(project.id) && (filter === 'all' || project.agentId === filter))
  return visible.some((project) => project.id === selectedProjectId) ? selectedProjectId : visible[0]?.id ?? null
}

export function ProjectsPage({ apiSettings, apiKeyImport, autoImportEnabled = false, timeRange = 'all', highlightStyles = defaultPreferences.projectHighlightStyles, cachedResult, filterSettingsReady, uiState, uiStateReady, onUiStateChange, onCache, onClearSessionCache, onSessionCache, services, projectLibrary, sessionCache, sessionCacheVersion, sessions, filterStates, onFilterStateChange, onEditProject, onNewProject, onRevealProjectFolder }: { apiSettings?: import('../../../application/agent-api-settings').AgentApiSettingsServices; apiKeyImport?: import('../../../application/api-key-import').ApiKeyImportServices; autoImportEnabled?: boolean; timeRange?: Preferences['projectTimeRange']; highlightStyles?: Preferences['projectHighlightStyles']; cachedResult: ProjectDiscoveryResult | null; filterSettingsReady: boolean; uiState: ProjectUiState; uiStateReady: boolean; onUiStateChange: (state: ProjectUiState) => Promise<boolean>; onCache: (result: ProjectDiscoveryResult) => void; onClearSessionCache: () => void; onSessionCache: (projectId: string, result: ProjectSessionResult) => void; services: ProjectDiscoveryServices; projectLibrary?: ProjectLibraryServices; sessionCache: ReadonlyMap<string, ProjectSessionResult>; sessionCacheVersion: number; sessions: ProjectSessionServices; filterStates: Readonly<Record<string, boolean>>; onFilterStateChange: (id: string, enabled: boolean) => Promise<boolean>; onEditProject: (project: ProjectListItem) => void; onNewProject: () => void; onRevealProjectFolder: (path: string) => Promise<boolean> }) {
  const { t, i18n } = useTranslation()
  const [importRound, setImportRound] = useState(0)
  const [projects, setProjects] = useState<ProjectListItem[]>(cachedResult?.projects ?? [])
  const [loading, setLoading] = useState(!cachedResult || !filterSettingsReady || !uiStateReady)
  const [filterMenuOpen, setFilterMenuOpen] = useState(false)
  const [clearDialog, setClearDialog] = useState<ClearDialog | null>(null)
  const [clearFailures, setClearFailures] = useState<ClearFailures | null>(null)
  const [clearBusy, setClearBusy] = useState(false)
  const [newSessionBusy, setNewSessionBusy] = useState(false)
  const [hiddenOpen, setHiddenOpen] = useState(false)
  const [preferenceBusy, setPreferenceBusy] = useState(false)
  const preferencePending = useRef(false)
  const latestTimeRange = useRef(timeRange)
  latestTimeRange.current = timeRange
  const latestUiState = useRef(uiState)
  latestUiState.current = uiState
  const loaded = useRef(false)
  const mounted = useRef(true)
  const requestVersion = useRef(0)
  const filterMenu = useRef<HTMLDivElement>(null)
  const hiddenPanel = useRef<HTMLDivElement>(null)
  const { notification, showToast, dismissToast } = useStatusToast()
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const applyResult = useCallback((result: ProjectDiscoveryResult) => {
    setProjects(result.projects)
    // 首次进入选中第一项，刷新时保留有效选择。 / Select the first project initially; preserve a valid selection on refresh.
    const state = latestUiState.current
    const selectedProjectId = selectedVisibleProjectId(filterProjectsByTimeRange(result.projects, latestTimeRange.current), state.agentFilter, state.selectedProjectId, state.hiddenProjectIds)
    if (selectedProjectId !== state.selectedProjectId) void onUiStateChange({ ...state, selectedProjectId })
    onCache(result)
    if (result.incomplete) showToast(t('projects.incomplete'))
  }, [onCache, onUiStateChange, showToast, t, uiState])
  const refresh = useCallback((clearSessionCache = false, newMaintenanceRound = true) => {
    if (clearSessionCache) onClearSessionCache()
    const currentRequest = ++requestVersion.current
    if (newMaintenanceRound) {
      if (projectLibrary?.resetAutoMaintenance) projectLibrary.resetAutoMaintenance()
      else projectLibrary?.autoImport?.invalidate()
    }
    setLoading(true)
    void services.load(filterStates, clearSessionCache).then((result) => {
      if (mounted.current && currentRequest === requestVersion.current) { if (newMaintenanceRound) setImportRound(value => value + 1); applyResult(result) }
    }).catch(() => {
      if (mounted.current && currentRequest === requestVersion.current) showToast(t('projects.failed'))
    }).finally(() => {
      if (mounted.current && currentRequest === requestVersion.current) setLoading(false)
    })
  }, [applyResult, filterStates, onClearSessionCache, services, showToast, t, projectLibrary])
  useEffect(() => {
    if (loaded.current || !filterSettingsReady || !uiStateReady) return
    loaded.current = true
    if (cachedResult) {
      applyResult(cachedResult)
      setLoading(false)
    } else refresh()
  }, [applyResult, cachedResult, filterSettingsReady, refresh, uiStateReady])
  const filterStateKey = JSON.stringify(Object.entries(filterStates).sort(([left], [right]) => left.localeCompare(right)))
  const appliedFilterStateKey = useRef(filterStateKey)
  useEffect(() => {
    if (!loaded.current || appliedFilterStateKey.current === filterStateKey) return
    appliedFilterStateKey.current = filterStateKey
    refresh()
  }, [filterStateKey, refresh])
  useEffect(() => {
    if (!filterMenuOpen) return
    const outside = (event: PointerEvent) => { if (!filterMenu.current?.contains(event.target as Node)) setFilterMenuOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [filterMenuOpen])
  useEffect(() => {
    if (!hiddenOpen) return
    const outside = (event: PointerEvent) => {
      if (!hiddenPanel.current?.contains(event.target as Node)) setHiddenOpen(false)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setHiddenOpen(false) }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [hiddenOpen])
  const [filterNow, setFilterNow] = useState(Date.now)
  useEffect(() => {
    if (timeRange === 'all') return
    const refreshTime = () => setFilterNow(Date.now())
    refreshTime()
    const timer = window.setInterval(refreshTime, 60000)
    window.addEventListener('focus', refreshTime)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refreshTime) }
  }, [timeRange])
  const timeFiltered = filterProjectsByTimeRange(projects, timeRange, filterNow)
  const filtered = timeFiltered.filter((project) => uiState.agentFilter === 'all' || project.agentId === uiState.agentFilter)
  const visible = filtered.filter(project => !uiState.hiddenProjectIds.includes(project.id))
  const hidden = projects.filter(project => uiState.hiddenProjectIds.includes(project.id))
  const nextSelection = selectedVisibleProjectId(timeFiltered, uiState.agentFilter, uiState.selectedProjectId, uiState.hiddenProjectIds)
  useEffect(() => {
    if (!loading && uiStateReady && nextSelection !== uiState.selectedProjectId) void onUiStateChange({ ...uiState, selectedProjectId: nextSelection })
  }, [loading, uiStateReady, nextSelection, uiState, onUiStateChange])
  const currentProject = visible.find((project) => project.id === uiState.selectedProjectId)
  useEffect(() => { if (!currentProject) projectLibrary?.autoImport?.clearCurrent() }, [currentProject, projectLibrary?.autoImport])
  const changeAgentFilter = (agentFilter: ProjectUiState['agentFilter']) => {
    const selectedProjectId = selectedVisibleProjectId(timeFiltered, agentFilter, uiState.selectedProjectId, uiState.hiddenProjectIds)
    onUiStateChange({ ...uiState, agentFilter, selectedProjectId })
  }
  const savePreference = async (state: ProjectUiState) => {
    if (preferencePending.current) return
    preferencePending.current = true
    setPreferenceBusy(true)
    try { if (!await onUiStateChange(state)) showToast(t('projects.preferenceSaveFailed')) }
    catch { showToast(t('projects.preferenceSaveFailed')) }
    finally { preferencePending.current = false; setPreferenceBusy(false) }
  }
  const hideProject = (id: string) => {
    const hiddenProjectIds = [...uiState.hiddenProjectIds, id]
    const index = visible.findIndex(project => project.id === id)
    const selectedProjectId = uiState.selectedProjectId === id ? (visible[index + 1] ?? visible[index - 1])?.id ?? null : uiState.selectedProjectId
    void savePreference({ ...uiState, hiddenProjectIds, selectedProjectId })
  }
  const projectLabel = (project: ProjectListItem) => <span className="projects-project-label"><span aria-hidden="true" className="projects-icon" style={mask(folderIcon)} /><span className={`projects-project-label__name${uiState.projectHighlights[project.id] ? ` project-highlight--${highlightStyles[uiState.projectHighlights[project.id]]}` : ''}`}>{project.name || t('projects.unknownPath')}</span><ProjectManagementIndicator managed={project.managed === true} /></span>
  const projectLogo = (project: ProjectListItem) => <img className="projects-agent-logo" data-monochrome={project.agentId === 'codex' || undefined} alt={t(`initialization.agents.${project.agentId}`)} src={agentIcons[project.agentId]} />
  const selectableFilters = services.filters.filter((definition) => definition.userConfigurable)
  const activeFilterCount = selectableFilters.filter((definition) => filterStates[definition.id] ?? definition.defaultEnabled).length
  const inspectProjectClear = async (project: ProjectListItem) => {
    if (!project.path || !projectLibrary || clearBusy) return
    setClearDialog({ project, recordsOnly: true })
  }

  const clearProject = async (mode: import('../../../contracts/project-write').ProjectClearMode) => {
    const path = clearDialog?.project.path
    if (!clearDialog || !path || !projectLibrary || clearBusy) return
    setClearBusy(true)
    const { project } = clearDialog
    try {
      const result = await projectLibrary.clearProject({ path, agentId: project.agentId }, mode)
      setClearDialog(null)
      if (!result.ok) { setClearFailures({ project, paths: [], generic: true }); return }
      refresh(true)
      if (result.value.failedPaths.length) setClearFailures({ project, paths: result.value.failedPaths, generic: false })
      else showToast(t('projects.cleared'))
    } finally { setClearBusy(false) }
  }
  const startNewSession = async () => {
    if (!currentProject?.path || newSessionBusy) return
    setNewSessionBusy(true)
    try {
      await sessions.startNew(currentProject)
      showToast(t('session.launched'))
    } catch { showToast(t('session.newFailed')) }
    finally { setNewSessionBusy(false) }
  }
  return <section className="projects-layout" aria-label={t('navigation.projects')}>
    <aside className="projects-sidebar">
      <Button className="projects-create" onClick={onNewProject}><span className="projects-icon" style={mask(plusIcon)} />{t('newProject.title')}</Button>
      <section className="projects-list-panel">
        <header className="projects-list-header"><h1><img src={new URL('../../../../asset/sticker.svg', import.meta.url).href} alt="" />{t('projects.title')}</h1>
          <div className="projects-list-header__actions">{selectableFilters.length > 0 && <div className="projects-rule-filter" ref={filterMenu}>
            <button aria-expanded={filterMenuOpen} aria-label={t('projects.ruleFilters')} className={`projects-header-icon-button projects-rule-filter__trigger${activeFilterCount ? ' is-active' : ''}`} onClick={() => setFilterMenuOpen((open) => !open)} title={t('projects.ruleFilters')} type="button"><span aria-hidden="true" style={mask(filterIcon)} />{activeFilterCount > 0 && <span className="projects-rule-filter__count">{activeFilterCount}</span>}</button>
            {filterMenuOpen && <div aria-label={t('projects.ruleFilters')} className="projects-rule-filter__menu">{selectableFilters.map((definition) => {
              const enabled = filterStates[definition.id] ?? definition.defaultEnabled
              return <label key={definition.id}><Checkbox checked={enabled} onChange={(event) => { const next = event.currentTarget.checked; void onFilterStateChange(definition.id, next).then((saved) => { if (!saved) showToast(t('projects.filterSaveFailed')) }) }} /><span>{t(definition.labelKey)}</span></label>
            })}</div>}
          </div>}<AgentPickerMini className={`projects-agent-filter${uiState.agentFilter === 'all' ? ' is-all' : ''}`} label={t('projects.filter')} onChange={(id) => changeAgentFilter(id as ProjectUiState['agentFilter'])} options={[{ id: 'all', icon: allIcon, label: t('projects.all') }, ...services.agentIds.map((id) => ({ id, icon: agentIcons[id], label: t(`initialization.agents.${id}`) }))]} value={uiState.agentFilter} />
            <button aria-label={t('projects.refresh')} className="projects-header-icon-button projects-refresh" disabled={loading} onClick={() => refresh(true)} type="button"><span aria-hidden="true" style={mask(refreshIcon)} /></button>
          </div>
        </header>
        <ListContainer className="projects-list" label={t('projects.title')} activeId={uiState.selectedProjectId} onSelect={(selectedProjectId) => onUiStateChange({ ...uiState, selectedProjectId })} loading={loading}
          placeholder={loading ? <p className="projects-empty">{t('projects.loading')}</p> : visible.length === 0 ? <p className="projects-empty">{t('projects.empty')}</p> : undefined}
          items={visible.map((project) => ({
            id: project.id,
            label: projectLabel(project),
            leading: projectLogo(project),
            action: <ProjectRowMenu name={project.name} highlight={uiState.projectHighlights[project.id]} disabled={preferenceBusy} onHide={() => hideProject(project.id)} onHighlight={(level) => {
              const projectHighlights = { ...uiState.projectHighlights }
              if (projectHighlights[project.id] === level) delete projectHighlights[project.id]
              else projectHighlights[project.id] = level
              void savePreference({ ...uiState, projectHighlights })
            }} />,
          }))} />
      </section>
      <div className="projects-hidden-space" aria-hidden="true" />
      <div ref={hiddenPanel} className={`projects-hidden${hiddenOpen ? ' is-open' : ''}`}>
        <button type="button" className="projects-hidden-toggle" aria-expanded={hiddenOpen} onClick={() => setHiddenOpen(open => !open)}><span aria-hidden="true" className="projects-icon" style={mask(ghostIcon)} /><span>{t('projects.hidden')}</span><span className="projects-hidden-count">× {hidden.length}</span></button>
        <div className="projects-hidden-body" inert={!hiddenOpen} aria-hidden={!hiddenOpen}><div className="projects-hidden-list">{hidden.map(project => <div key={project.id} className="projects-hidden-row">{projectLogo(project)}{projectLabel(project)}<button type="button" disabled={preferenceBusy} onClick={() => void savePreference({ ...uiState, hiddenProjectIds: uiState.hiddenProjectIds.filter(id => id !== project.id), selectedProjectId: uiState.selectedProjectId ?? (uiState.agentFilter === 'all' || uiState.agentFilter === project.agentId ? project.id : null) })}>{t('projects.unhide')}</button></div>)}</div><button type="button" className="projects-hidden-collapse" aria-label={t('projects.collapseHidden')} onClick={() => setHiddenOpen(false)}><span aria-hidden="true" className="projects-icon" style={mask(collapseIcon)} /></button></div>
      </div>
    </aside>
    <div className="projects-placeholders">
      <section className="projects-session-panel" aria-label={t('projects.sessions')}><PanelHeader title={<>{t('projects.sessions')}{currentProject && <span className="projects-session-count" aria-label={t('projects.sessionCount', { count: currentProject.sessionCount })}>× {currentProject.sessionCount}</span>}</>} actions={<Button className="projects-new-session" disabled={!currentProject?.path || newSessionBusy} onClick={() => void startNewSession()} variant="ghost"><span aria-hidden="true" style={mask(plusIcon)} />{t('projects.newSession')}</Button>} />
        {currentProject && <ProjectSessions key={currentProject.id} cachedResult={sessionCache.get(currentProject.id)} cacheVersion={sessionCacheVersion} onCache={(result) => onSessionCache(currentProject.id, result)} project={currentProject} services={sessions} notify={showToast} onDeleted={refresh} />}
      </section>
      <section aria-label={t('projects.overview')} className="projects-overview-panel"><PanelHeader title={t('projects.overview')} description={t('projects.overviewHint')} actions={<>{currentProject?.path && currentProject.managed && !currentProject.isHomeDirectory && projectLibrary && <Button aria-label={t('projects.clearConfiguration')} className="projects-overview-clear" disabled={clearBusy} onClick={() => void inspectProjectClear(currentProject)} title={t('projects.clearConfiguration')} variant="text"><span aria-hidden="true" style={mask(trashIcon)} /></Button>}{currentProject?.managed && !currentProject.isHomeDirectory && <Button className="agents-content__edit" disabled={!currentProject.path} onClick={() => onEditProject(currentProject)}>{t('projects.edit')}</Button>}</>} />
        {currentProject && <div className="projects-overview-summary">
          <div className="projects-overview-project"><img className="projects-overview-agent-logo" alt={t(`initialization.agents.${currentProject.agentId}`)} src={agentIcons[currentProject.agentId]} />{currentProject.path ? <button aria-label={t('localFileActions.reveal')} className="projects-overview-path" onClick={() => void onRevealProjectFolder(currentProject.path!).then((ok) => { if (!ok) showToast(t('projects.revealFailed')) }).catch(() => showToast(t('projects.revealFailed')))} title={t('localFileActions.reveal')} type="button">{formatPath(currentProject.path)}</button> : <span className="projects-overview-path">{t('projects.unknownPath')}</span>}</div>
          <div className="projects-overview-times"><span className="projects-overview-updated" aria-label={t('projects.latestSessionUpdate')}><span aria-hidden="true" className="projects-overview-clock" style={mask(clockIcon)} /><time dateTime={currentProject.updatedAt ? new Date(currentProject.updatedAt).toISOString() : undefined}>{currentProject.updatedAt && Number.isFinite(currentProject.updatedAt) ? formatRelativeTime(currentProject.updatedAt, i18n.language) : <EmptyValue />}</time></span><span>{t('projects.createdAt')} <time dateTime={currentProject.createdAt ? new Date(currentProject.createdAt).toISOString() : undefined}>{localDate(currentProject.createdAt)}</time></span><span>{t('projects.createdBy')} {currentProject.createdBy === 'cli' || currentProject.agentId === 'claude' && currentProject.createdBy !== 'desktop' ? t('technicalLabels.cli') : currentProject.createdBy === 'desktop' ? t('technicalLabels.desktop') : <EmptyValue />}</span></div>
          {projectLibrary && <ProjectOverview
            apiSettings={apiSettings}
            apiKeyImport={apiKeyImport}
            agent={{name: t(`initialization.agents.${currentProject.agentId}`), logo: agentIcons[currentProject.agentId]}}
            autoImportEnabled={autoImportEnabled}
            importRound={importRound}
            onCustomConfig={() => onEditProject(currentProject)}
            onNotice={showToast}
            onSaved={() => refresh(true, false)}
            project={currentProject}
            services={projectLibrary}
          />}
        </div>}
      </section>
    </div>
    {clearDialog && <ActionDialog className="modal-delete modal-project-delete" title={<>{t('projects.clearWarning')}</>} busy={clearBusy} onClose={() => setClearDialog(null)} footer={<><Button disabled={clearBusy} onClick={() => setClearDialog(null)} variant="secondary">{t('projects.clearCancel')}</Button><Button variant="danger" disabled={clearBusy} onClick={() => void clearProject(clearDialog.recordsOnly ? 'recordsOnly' : 'deleteAll')}>{t('projects.clearDelete')}</Button></>}><p>{t('projects.clearIrreversible')}</p>
      <div className="projects-clear-dialog__options">
        <label><Radio name="project-clear-mode" checked={clearDialog.recordsOnly} disabled={clearBusy} onChange={() => setClearDialog(current => current ? { ...current, recordsOnly: true } : current)} /><span>{t('projects.clearRecordsOnly')}<br /><span>{t('projects.clearRecordsHint')}</span></span></label>
        <label><Radio name="project-clear-mode" checked={!clearDialog.recordsOnly} disabled={clearBusy} onChange={() => setClearDialog(current => current ? { ...current, recordsOnly: false } : current)} /><span>{t('projects.clearResourcesHint')}</span></label>
      </div></ActionDialog>}
    {clearFailures && <ActionDialog title={t('projects.clearFailed')} onClose={() => setClearFailures(null)} footer={<Button onClick={() => setClearFailures(null)}>{t('operationError.close')}</Button>}>{clearFailures.generic ? <p>{t('projects.clearGenericFailed')}</p> : <><ul className="projects-clear-dialog__paths">{clearFailures.paths.map((path) => <li key={path}><button onClick={() => void onRevealProjectFolder(`${clearFailures.project.path}/${path}`).then((ok) => { if (!ok) showToast(t('projects.revealFailed')) }).catch(() => showToast(t('projects.revealFailed')))} type="button">{formatPath(path)}</button></li>)}</ul><p>{t('projects.clearFailedHint')}</p></>}</ActionDialog>}
    <StatusToast notification={notification} onDismiss={dismissToast} />
  </section>
}
