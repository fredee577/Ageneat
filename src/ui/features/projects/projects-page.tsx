import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectDiscoveryResult, ProjectDiscoveryServices, ProjectListItem } from '../../../contracts/project-discovery'
import { Button } from '../../components/button'
import { AgentPickerMini } from '../../components/agent-picker-mini'
import { Checkbox } from '../../components/form-controls'
import { ListContainer } from '../../components/list-container'
import { ProjectManagementIndicator } from '../../components/project-management-indicator'
import { StatusToast, useStatusToast } from '../../components/status-toast'
import { ActionDialog } from '../../components/action-dialog'
import type { ProjectSessionResult, ProjectSessionServices } from '../../../contracts/project-session'
import { ProjectSessions } from './project-sessions'
import { ProjectOverview } from './project-overview'
import type { ProjectLibraryServices } from '../../../application/project-library'
import type { ProjectUiState } from '../../../contracts/ui-state'

const agentIcons: Record<string, string> = {
  claude: new URL('../../../../asset/agentlogo/claude.svg', import.meta.url).href,
  codex: new URL('../../../../asset/agentlogo/openai.svg', import.meta.url).href,
  piAgent: new URL('../../../../asset/agentlogo/pi.svg', import.meta.url).href,
  hermesAgent: new URL('../../../../asset/agentlogo/hermes.png', import.meta.url).href,
}
const folderIcon = new URL('../../../../asset/folder-open.svg', import.meta.url).href
const plusIcon = new URL('../../../../asset/plus.svg', import.meta.url).href
const refreshIcon = new URL('../../../../asset/rotate-cw.svg', import.meta.url).href
const clockIcon = new URL('../../../../asset/clock.svg', import.meta.url).href
const filterIcon = new URL('../../../../asset/funnel-plus.svg', import.meta.url).href
const trashIcon = new URL('../../../../asset/trash.svg', import.meta.url).href
const mask = (src: string) => ({ maskImage: `url(${JSON.stringify(src)})`, WebkitMaskImage: `url(${JSON.stringify(src)})` })

type ClearDialog = { project: ProjectListItem; modifiedPaths: string[] }
type ClearFailures = { project: ProjectListItem; paths: string[]; generic: boolean }

function relativeTime(value?: number): string {
  if (!value || !Number.isFinite(value)) return '—'
  const elapsed = Math.max(0, Date.now() - value) / 1000
  const unit = elapsed >= 86400 ? 'day' : elapsed >= 3600 ? 'hour' : elapsed >= 60 ? 'minute' : 'second'
  return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(-Math.floor(elapsed / ({ day: 86400, hour: 3600, minute: 60, second: 1 }[unit])), unit)
}

function localDate(value?: number): string {
  if (!value || !Number.isFinite(value)) return '—'
  const date = new Date(value)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function selectedVisibleProjectId(projects: readonly ProjectListItem[], filter: ProjectUiState['agentFilter'], selectedProjectId: string | null): string | null {
  const visible = projects.filter((project) => filter === 'all' || project.agentId === filter)
  return visible.some((project) => project.id === selectedProjectId) ? selectedProjectId : visible[0]?.id ?? null
}

export function ProjectsPage({ cachedResult, filterSettingsReady, uiState, uiStateReady, onUiStateChange, onCache, onClearSessionCache, onSessionCache, services, projectLibrary, sessionCache, sessionCacheVersion, sessions, filterStates, onFilterStateChange, onEditProject, onReusePreviousSetup, onNewProject, onRevealProjectFolder }: { cachedResult: ProjectDiscoveryResult | null; filterSettingsReady: boolean; uiState: ProjectUiState; uiStateReady: boolean; onUiStateChange: (state: ProjectUiState) => void; onCache: (result: ProjectDiscoveryResult) => void; onClearSessionCache: () => void; onSessionCache: (projectId: string, result: ProjectSessionResult) => void; services: ProjectDiscoveryServices; projectLibrary?: ProjectLibraryServices; sessionCache: ReadonlyMap<string, ProjectSessionResult>; sessionCacheVersion: number; sessions: ProjectSessionServices; filterStates: Readonly<Record<string, boolean>>; onFilterStateChange: (id: string, enabled: boolean) => Promise<boolean>; onEditProject: (project: ProjectListItem) => void; onReusePreviousSetup?: (project: ProjectListItem, presetId: string) => void; onNewProject: () => void; onRevealProjectFolder: (path: string) => Promise<boolean> }) {
  const { t } = useTranslation()
  const [projects, setProjects] = useState<ProjectListItem[]>(cachedResult?.projects ?? [])
  const [loading, setLoading] = useState(!cachedResult || !filterSettingsReady || !uiStateReady)
  const [filterMenuOpen, setFilterMenuOpen] = useState(false)
  const [clearDialog, setClearDialog] = useState<ClearDialog | null>(null)
  const [clearFailures, setClearFailures] = useState<ClearFailures | null>(null)
  const [clearBusy, setClearBusy] = useState(false)
  const [newSessionBusy, setNewSessionBusy] = useState(false)
  const loaded = useRef(false)
  const mounted = useRef(true)
  const requestVersion = useRef(0)
  const filterMenu = useRef<HTMLDivElement>(null)
  const { notification, showToast, dismissToast } = useStatusToast()
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const applyResult = useCallback((result: ProjectDiscoveryResult) => {
    setProjects(result.projects)
    // 首次进入选中第一项，刷新时保留有效选择。 / Select the first project initially; preserve a valid selection on refresh.
    const selectedProjectId = selectedVisibleProjectId(result.projects, uiState.agentFilter, uiState.selectedProjectId)
    if (selectedProjectId !== uiState.selectedProjectId) onUiStateChange({ ...uiState, selectedProjectId })
    onCache(result)
    if (result.incomplete) showToast(t('projects.incomplete'))
  }, [onCache, onUiStateChange, showToast, t, uiState])
  const refresh = useCallback((clearSessionCache = false) => {
    if (clearSessionCache) onClearSessionCache()
    const currentRequest = ++requestVersion.current
    setLoading(true)
    void services.load(filterStates, clearSessionCache).then((result) => {
      if (mounted.current && currentRequest === requestVersion.current) applyResult(result)
    }).catch(() => {
      if (mounted.current && currentRequest === requestVersion.current) showToast(t('projects.failed'))
    }).finally(() => {
      if (mounted.current && currentRequest === requestVersion.current) setLoading(false)
    })
  }, [applyResult, filterStates, onClearSessionCache, services, showToast, t])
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
  const visible = projects.filter((project) => uiState.agentFilter === 'all' || project.agentId === uiState.agentFilter)
  const currentProject = visible.find((project) => project.id === uiState.selectedProjectId)
  const changeAgentFilter = (agentFilter: ProjectUiState['agentFilter']) => {
    const selectedProjectId = selectedVisibleProjectId(projects, agentFilter, uiState.selectedProjectId)
    onUiStateChange({ agentFilter, selectedProjectId })
  }
  const selectableFilters = services.filters.filter((definition) => definition.userConfigurable)
  const activeFilterCount = selectableFilters.filter((definition) => filterStates[definition.id] ?? definition.defaultEnabled).length
  const inspectProjectClear = async (project: ProjectListItem) => {
    if (!project.path || !projectLibrary || clearBusy) return
    setClearBusy(true)
    try {
      const result = await projectLibrary.inspectProjectClear({ path: project.path, agentId: project.agentId })
      if (!result.ok) { showToast(t('projects.clearInspectFailed')); return }
      setClearDialog({ project, modifiedPaths: result.value.modifiedPaths })
    } finally { setClearBusy(false) }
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
        <header className="projects-list-header"><h1>{t('projects.title')}</h1>
          <div className="projects-list-header__actions">{selectableFilters.length > 0 && <div className="projects-rule-filter" ref={filterMenu}>
            <button aria-expanded={filterMenuOpen} aria-label={t('projects.ruleFilters')} className={`projects-header-icon-button projects-rule-filter__trigger${activeFilterCount ? ' is-active' : ''}`} onClick={() => setFilterMenuOpen((open) => !open)} title={t('projects.ruleFilters')} type="button"><span aria-hidden="true" style={mask(filterIcon)} />{activeFilterCount > 0 && <span className="projects-rule-filter__count">{activeFilterCount}</span>}</button>
            {filterMenuOpen && <div aria-label={t('projects.ruleFilters')} className="projects-rule-filter__menu">{selectableFilters.map((definition) => {
              const enabled = filterStates[definition.id] ?? definition.defaultEnabled
              return <label key={definition.id}><Checkbox checked={enabled} onChange={(event) => { const next = event.currentTarget.checked; void onFilterStateChange(definition.id, next).then((saved) => { if (!saved) showToast(t('projects.filterSaveFailed')) }) }} /><span>{t(definition.labelKey)}</span></label>
            })}</div>}
          </div>}<AgentPickerMini label={t('projects.filter')} onChange={(id) => changeAgentFilter(id as ProjectUiState['agentFilter'])} options={[{ id: 'all', iconText: 'All', label: t('projects.all') }, ...services.agentIds.map((id) => ({ id, icon: agentIcons[id], label: t(`initialization.agents.${id}`) }))]} value={uiState.agentFilter} />
            <button aria-label={t('projects.refresh')} className="projects-header-icon-button projects-refresh" disabled={loading} onClick={() => refresh(true)} type="button"><span aria-hidden="true" style={mask(refreshIcon)} /></button>
          </div>
        </header>
        <ListContainer className="projects-list" label={t('projects.title')} activeId={uiState.selectedProjectId} onSelect={(selectedProjectId) => onUiStateChange({ ...uiState, selectedProjectId })} loading={loading}
          placeholder={loading ? <p className="projects-empty">{t('projects.loading')}</p> : visible.length === 0 ? <p className="projects-empty">{t('projects.empty')}</p> : undefined}
          items={visible.map((project) => ({
            id: project.id,
            label: <span className="projects-project-label"><span aria-hidden="true" className="projects-icon" style={mask(folderIcon)} /><span className="projects-project-label__name">{project.name || t('projects.unknownPath')}</span><ProjectManagementIndicator managed={project.managed === true} /></span>,
            leading: <img className="projects-agent-logo" alt={t(`initialization.agents.${project.agentId}`)} src={agentIcons[project.agentId]} />,
            trailing: <span className="projects-row-count" aria-label={t('projects.sessionCount', { count: project.sessionCount })}>× {project.sessionCount}</span>,
          }))} />
      </section>
    </aside>
    <div className="projects-placeholders">
      <section className="projects-session-panel" aria-label={t('projects.sessions')}><header className="projects-sessions-header"><h2>{t('projects.sessions')}</h2><Button className="projects-new-session" disabled={!currentProject?.path || newSessionBusy} onClick={() => void startNewSession()} variant="ghost"><span aria-hidden="true" style={mask(plusIcon)} />{t('projects.newSession')}</Button></header>
        {currentProject && <ProjectSessions key={currentProject.id} cachedResult={sessionCache.get(currentProject.id)} cacheVersion={sessionCacheVersion} onCache={(result) => onSessionCache(currentProject.id, result)} project={currentProject} services={sessions} notify={showToast} onDeleted={refresh} />}
      </section>
      <section aria-label={t('projects.overview')} className="projects-overview-panel"><header className="projects-overview-header"><h2>{t('projects.overview')}<span>{t('projects.overviewHint')}</span></h2><div className="projects-overview-actions">{currentProject?.path && currentProject.managed && !currentProject.isHomeDirectory && projectLibrary && <Button aria-label={t('projects.clearConfiguration')} className="projects-overview-clear" disabled={clearBusy} onClick={() => void inspectProjectClear(currentProject)} title={t('projects.clearConfiguration')} variant="text"><span aria-hidden="true" style={mask(trashIcon)} /></Button>}{currentProject?.managed && !currentProject.isHomeDirectory && <Button className="agents-content__edit" disabled={!currentProject.path} onClick={() => onEditProject(currentProject)}>{t('projects.edit')}</Button>}</div></header>
        {currentProject && <div className="projects-overview-summary">
          <div className="projects-overview-project"><img className="projects-overview-agent-logo" alt={t(`initialization.agents.${currentProject.agentId}`)} src={agentIcons[currentProject.agentId]} />{currentProject.path ? <button aria-label={t('localFileActions.reveal')} className="projects-overview-path" onClick={() => void onRevealProjectFolder(currentProject.path!).then((ok) => { if (!ok) showToast(t('projects.revealFailed')) }).catch(() => showToast(t('projects.revealFailed')))} title={t('localFileActions.reveal')} type="button">{currentProject.path}</button> : <span className="projects-overview-path">{t('projects.unknownPath')}</span>}</div>
          <div className="projects-overview-times"><span className="projects-overview-updated" aria-label={t('projects.latestSessionUpdate')}><span aria-hidden="true" className="projects-overview-clock" style={mask(clockIcon)} /><time dateTime={currentProject.updatedAt ? new Date(currentProject.updatedAt).toISOString() : undefined}>{relativeTime(currentProject.updatedAt)}</time></span><span>{t('projects.createdAt')} <time dateTime={currentProject.createdAt ? new Date(currentProject.createdAt).toISOString() : undefined}>{localDate(currentProject.createdAt)}</time></span></div>
          {projectLibrary && <ProjectOverview
            onCustomConfig={() => onEditProject(currentProject)}
            onNotice={showToast}
            onReusePreviousSetup={(presetId) => onReusePreviousSetup?.(currentProject, presetId)}
            onSaved={() => refresh(true)}
            project={currentProject}
            services={projectLibrary}
          />}
        </div>}
      </section>
    </div>
    {clearDialog && <ActionDialog title={<span className="projects-clear-dialog__warning">{t('projects.clearWarning')}</span>} busy={clearBusy} onClose={() => setClearDialog(null)} footer={<><Button disabled={clearBusy} onClick={() => setClearDialog(null)} variant="secondary">{t('projects.clearCancel')}</Button>{clearDialog.modifiedPaths.length > 0 && <Button disabled={clearBusy} onClick={() => void clearProject('keepModified')} variant="secondary">{t('projects.keepAndDelete')}</Button>}<Button className="projects-clear-confirm" disabled={clearBusy} onClick={() => void clearProject('deleteAll')}>{clearDialog.modifiedPaths.length > 0 ? t('projects.deleteAll') : t('projects.clearDelete')}</Button></>}><p>{t('projects.clearDescription')}<br />{t('projects.clearIrreversible')}</p>{clearDialog.modifiedPaths.length > 0 && <><h3 className="projects-clear-dialog__subtitle">{t('projects.modifiedFiles')}</h3><p>{t('projects.modifiedFilesHint')}</p><ul className="projects-clear-dialog__paths">{clearDialog.modifiedPaths.map((path) => <li key={path}><button onClick={() => void onRevealProjectFolder(`${clearDialog.project.path ?? ''}/${path}`).then((ok) => { if (!ok) showToast(t('projects.revealFailed')) }).catch(() => showToast(t('projects.revealFailed')))} type="button">{path}</button></li>)}</ul></>}</ActionDialog>}
    {clearFailures && <ActionDialog title={t('projects.clearFailed')} onClose={() => setClearFailures(null)} footer={<Button onClick={() => setClearFailures(null)}>{t('operationError.close')}</Button>}>{clearFailures.generic ? <p>{t('projects.clearGenericFailed')}</p> : <><ul className="projects-clear-dialog__paths">{clearFailures.paths.map((path) => <li key={path}><button onClick={() => void onRevealProjectFolder(`${clearFailures.project.path}/${path}`).then((ok) => { if (!ok) showToast(t('projects.revealFailed')) }).catch(() => showToast(t('projects.revealFailed')))} type="button">{path}</button></li>)}</ul><p>{t('projects.clearFailedHint')}</p></>}</ActionDialog>}
    <StatusToast notification={notification} onDismiss={dismissToast} />
  </section>
}
