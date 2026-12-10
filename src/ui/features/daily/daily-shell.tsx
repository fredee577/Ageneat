import { useDailyNavigation } from './use-daily-navigation'
import { ResourcePreviewLibraryContext } from '../../components/resource-preview-card'
import { PluginScanDialog } from '../plugin-scan/plugin-scan-dialog'
import { StatusToast, useStatusToast } from '../../components/status-toast'
import { ApiKeyDialog } from '../api-key/api-key-dialog'
import type { ApiKeyImportServices } from '../../../application/api-key-import'
import { SkillImportDialog } from '../skill-import/skill-import-dialog'
import type { SkillImportServices } from '../../../application/skill-import'
import { EditorSaveContext, UnsavedChangesDialog } from '../../components/unsaved-changes-dialog'
import { useContext } from 'react'
import { HomePage } from '../home/home-page'
import { SettingsPage, type SettingsPageProps } from '../settings/settings-page'
import { AgentsPage, type AgentsPageProps } from '../agents/agents-page'
import type { ProjectLibraryServices } from '../../../application/project-library'
import { NewProjectPage } from '../projects/new-project-page'
import { ProjectsPage } from '../projects/projects-page'
import type { ProjectDiscoveryServices } from '../../../contracts/project-discovery'
import type { ProjectDiscoveryResult } from '../../../contracts/project-discovery'
import type { ProjectListItem } from '../../../contracts/project-discovery'
import type { ProjectListFilterSettings } from '../../../contracts/project-discovery'
import type { ProjectSessionServices } from '../../../contracts/project-session'
import type { ProjectSessionResult } from '../../../contracts/project-session'
import type { InitialSessionServices } from '../../../application/initial-session'
import { defaultProjectUiState, type ProjectUiState } from '../../../contracts/ui-state'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppNavigation, type NavigationItem } from '../../components/app-navigation'
import { AppTopBar } from '../../components/app-top-bar'
import { LibraryPage, type LibraryPageProps } from '../library/library-page'

export function DailyShell({ agentApiSettings, pluginScan, resourceDelete, setLibraryArchive, updatePresetDetails, removeLibraryEntry, apiKeyImport, skillImport, userAutoImport, userMaintenance, sharedSkills, copyResource, checkLaunchCommand, libraryPinSettings, settingsPageProps, agentConfiguration, agentConfig, activeAgentIds, refreshAgents, discoveryBusy, discoveryError, loadAgentInstallations, checkLatestVersion, onChooseProjectFolder, projectLibrary, projectDiscovery, projectSessions, initialSessions, readPluginFiles, mcpServices, instructionServices, loadLibrary, readLibraryTree, saveLibraryNote, saveLibraryTags, onRevealLibraryPath, onRevealProjectFolder, onRevealAgentConfigRoot, backupDirectory, onOpenBackupDirectory, projectFilterSettings, projectUiStateSettings }: { agentApiSettings?: import('../../../application/agent-api-settings').AgentApiSettingsServices; pluginScan?: import('../../../application/plugin-scan').PluginScanServices; resourceDelete?: LibraryPageProps['resourceDelete']; setLibraryArchive?: LibraryPageProps['setArchive']; updatePresetDetails?: LibraryPageProps['updatePresetDetails']; removeLibraryEntry?: LibraryPageProps['removeEntry']; apiKeyImport?: ApiKeyImportServices; skillImport?: SkillImportServices; userMaintenance?: ReturnType<typeof import('../../../application/project-resource-maintenance').createProjectResourceMaintenance>; userAutoImport?: import('../../../application/project-auto-import').ProjectAutoImportServices; sharedSkills?: import('../../../application/shared-skills').SharedSkillsServices; copyResource?: LibraryPageProps['copyResource']; checkLaunchCommand: AgentsPageProps['checkLaunchCommand']; libraryPinSettings: LibraryPageProps['pinSettings']; settingsPageProps: SettingsPageProps; agentConfiguration: (agentId: import('../../../domain/agent').ExecutableAgentId) => import('../../../application/agent-configuration').AgentConfigurationServices; agentConfig: AgentsPageProps['config']; activeAgentIds: AgentsPageProps['activeAgentIds']; refreshAgents: AgentsPageProps['refreshAgents']; discoveryBusy: boolean; discoveryError: AgentsPageProps['discoveryError']; loadAgentInstallations: AgentsPageProps['load']; checkLatestVersion: AgentsPageProps['checkLatestVersion']; onChooseProjectFolder: (defaultPath?: string) => Promise<string | null>; projectLibrary: ProjectLibraryServices; projectDiscovery: ProjectDiscoveryServices; projectSessions: ProjectSessionServices; initialSessions: InitialSessionServices; readPluginFiles: LibraryPageProps['readPluginFiles']; mcpServices: LibraryPageProps['instructionServices']; instructionServices: LibraryPageProps['instructionServices']; loadLibrary: LibraryPageProps['load']; readLibraryTree: LibraryPageProps['readLibraryTree']; saveLibraryNote?: LibraryPageProps['saveLibraryNote']; saveLibraryTags: LibraryPageProps['saveLibraryTags']; onRevealLibraryPath: LibraryPageProps['onRevealLibraryPath']; onRevealProjectFolder: (path: string) => Promise<boolean>; onRevealAgentConfigRoot: AgentsPageProps['onRevealConfigRoot']; backupDirectory: AgentsPageProps['backupDirectory']; onOpenBackupDirectory: AgentsPageProps['onOpenBackupDirectory']; projectFilterSettings: { load: () => Promise<ProjectListFilterSettings>; save: (settings: ProjectListFilterSettings) => Promise<boolean> }; projectUiStateSettings: { load: () => Promise<ProjectUiState>; save: (state: ProjectUiState) => Promise<boolean> } }) {
  const [presetEdit, setPresetEdit] = useState<{ presetId?: string } | null>(null)
  const [presetEditorBusy, setPresetEditorBusy] = useState(false)
  const [pluginScanOpen, setPluginScanOpen] = useState(false)
  const [apiKeyOpen, setApiKeyOpen] = useState(false)
  const { notification, showToast, dismissToast } = useStatusToast()
  const [importOpen, setImportOpen] = useState(false)
  const [libraryRevision, setLibraryRevision] = useState(0)
  const [librarySelection, setLibrarySelection] = useState<LibraryPageProps['selection']>()
  const [dismissedLibraryUnavailableKey, setDismissedLibraryUnavailableKey] = useState('')
  const { t } = useTranslation()
  const editorSave = useContext(EditorSaveContext)
  const [saveBeforeLeaveBusy, setSaveBeforeLeaveBusy] = useState(false)
  const [libraryDirty, setLibraryDirty] = useState(false)
  const [pendingNavigation, setPendingNavigation] = useState<NavigationItem | null>(null)
  const [activeItem, setActiveItem] = useDailyNavigation()

  // 页面卸载后仍保留卡片选择。 / Retain the card selection across page unmounts.
  const [selectedAgentId, setSelectedAgentId] = useState<import('../../../domain/agent').ExecutableAgentId | undefined>()
  const [agentEdit, setAgentEdit] = useState<{ agentId: import('../../../domain/agent').ExecutableAgentId; path: string } | null>(null)
  const loadAgentOverview = useMemo(() => (agentId: import('../../../domain/agent').ExecutableAgentId) => agentConfiguration(agentId).loadOverview(), [agentConfiguration])
  const agentServices = useMemo(() => agentEdit ? agentConfiguration(agentEdit.agentId) : null, [agentConfiguration, agentEdit])
  const [isNewProjectOpen, setNewProjectOpen] = useState(false)
  const [newProjectTarget, setNewProjectTarget] = useState<{ agentId: ProjectListItem['agentId']; path: string; presetId?: string } | null>(null)
  const projectScopeKey = `${activeAgentIds?.join(',') ?? ''}:${settingsPageProps.preferences?.autoManageProjectResources ?? false}:${settingsPageProps.preferences?.autoImportProjectResources ?? false}`
  const [projectCache, setProjectCache] = useState<ProjectDiscoveryResult | null>(null)
  const projectScopeRef = useRef(projectScopeKey)
  const projectScopeChanged = projectScopeRef.current !== projectScopeKey
  useEffect(() => {
    projectScopeRef.current = projectScopeKey
    setProjectCache(null)
    setProjectSessionCache(new Map())
  }, [projectScopeKey])
  const [projectSessionCache, setProjectSessionCache] = useState<ReadonlyMap<string, ProjectSessionResult>>(() => new Map())
  const [projectSessionCacheVersion, setProjectSessionCacheVersion] = useState(0)
  const [filterSettings, setFilterSettings] = useState<ProjectListFilterSettings>({ states: {} })
  const [filterSettingsReady, setFilterSettingsReady] = useState(false)
  const filterSettingsRef = useRef(filterSettings)
  const [projectUiState, setProjectUiState] = useState<ProjectUiState>(defaultProjectUiState)
  const [projectUiStateReady, setProjectUiStateReady] = useState(false)
  const projectUiStateRef = useRef(projectUiState)
  const savedProjectUiState = useRef(projectUiState)

  useEffect(() => {
    let active = true
    void projectFilterSettings.load()
      .then((settings) => {
        if (!active) return
        filterSettingsRef.current = settings
        setFilterSettings(settings)
      })
      .catch(() => undefined)
      .finally(() => { if (active) setFilterSettingsReady(true) })
    return () => { active = false }
  }, [projectFilterSettings])

  useEffect(() => {
    let active = true
    void projectUiStateSettings.load()
      .then((state) => {
        if (!active) return
        projectUiStateRef.current = state
        savedProjectUiState.current = state
        setProjectUiState(state)
      })
      .catch(() => undefined)
      .finally(() => { if (active) setProjectUiStateReady(true) })
    return () => { active = false }
  }, [projectUiStateSettings])

  const cacheProjectSessions = (projectId: string, result: ProjectSessionResult) => {
    setProjectSessionCache((current) => new Map(current).set(projectId, result))
  }
  const clearProjectSessionCache = () => {
    setProjectSessionCache(new Map())
    setProjectSessionCacheVersion((version) => version + 1)
  }
  const setProjectFilterState = async (id: string, enabled: boolean) => {
    const previous = filterSettingsRef.current
    const next = { states: { ...previous.states, [id]: enabled } }
    filterSettingsRef.current = next
    setFilterSettings(next)
    if (await projectFilterSettings.save(next)) return true
    if (filterSettingsRef.current === next) {
      filterSettingsRef.current = previous
      setFilterSettings(previous)
    }
    return false
  }
  const projectUiSaveQueue = useRef(Promise.resolve(true))
  const setPersistedProjectUiState = (state: ProjectUiState): Promise<boolean> => {
    projectUiStateRef.current = state
    setProjectUiState(state)
    // 顺序保存，避免较早请求覆盖最新偏好。 / Serialize saves to preserve the latest preferences.
    const saved = projectUiSaveQueue.current.then(async () => {
      const ok = await projectUiStateSettings.save(state)
      if (ok) savedProjectUiState.current = state
      return ok
    }).catch(() => false)
    projectUiSaveQueue.current = saved
    return saved.then((ok) => {
      if (!ok && projectUiStateRef.current === state) {
        projectUiStateRef.current = savedProjectUiState.current
        setProjectUiState(savedProjectUiState.current)
      }
      return ok
    })
  }

  const closeNewProject = () => { setNewProjectOpen(false); setNewProjectTarget(null) }
  const openNewProject = (target: { agentId: ProjectListItem['agentId']; path: string; presetId?: string } | null = null) => {
    setNewProjectTarget(target)
    setNewProjectOpen(true)
  }
  const agentNavigationGuard = useRef<((navigate: () => void) => void) | null>(null)
  const [agentPageRevision, setAgentPageRevision] = useState(0)
  const libraryTarget = useRef<LibraryPageProps['selection']>(undefined)
  const finishNavigation = (item: NavigationItem) => {
    if (item === 'library' && libraryTarget.current) { setLibrarySelection(libraryTarget.current); libraryTarget.current = undefined; setLibraryRevision(value => value + 1) }
    setActiveItem(item)
  }
  const changeNavigation = (item: NavigationItem, target?: LibraryPageProps['selection']) => {
    if (presetEditorBusy) return
    libraryTarget.current = target
    if (activeItem === 'library' && libraryDirty && (item !== activeItem || libraryTarget.current)) { setPendingNavigation(item); return }
    const navigate = () => {
      setPresetEdit(null)
      closeNewProject()
      setAgentEdit(null)
      if (item === 'agents') setAgentPageRevision(value => value + 1)
      finishNavigation(item)
    }
    if (activeItem === 'agents' && agentNavigationGuard.current) agentNavigationGuard.current(navigate)
    else navigate()
  }
  const completeProjectWrite = async ({ agentId, path }: { agentId: ProjectListItem['agentId']; path: string }) => {
    projectLibrary.modifiedCache?.invalidate(path, agentId)
    const previous = projectUiStateRef.current
    // 保留兼容的筛选条件；仅在目标项目被隐藏时切换 Agent。 / Keep compatible filters; switch agents only when the target is hidden.
    const agentFilter = previous.agentFilter === 'all' || previous.agentFilter === agentId ? previous.agentFilter : agentId
    // 返回列表前刷新发现缓存，避免首个会话已落盘但仍渲染旧列表。 / Refresh discovery before returning so the first session is present in the rendered list.
    const discovered = await projectDiscovery.load(filterSettingsRef.current.states, true)
    projectLibrary.autoImport?.invalidate()
    setPersistedProjectUiState({ ...previous, agentFilter, selectedProjectId: `${agentId}:${path}`, hiddenProjectIds: previous.hiddenProjectIds.filter(id => id !== `${agentId}:${path}`) })
    clearProjectSessionCache()
    setProjectCache(discovered)
    closeNewProject()
  }

  const viewLibraryResource = async (id: string) => {
    try {
      const result = await loadLibrary()
      const resource = result.ok ? result.value.items.find(item => item.id === id) : undefined
      if (!resource) { showToast(t('resourcePreview.libraryResourceUnavailable'), 'error'); return }
      changeNavigation('library', { category: resource.kind, resourceId: resource.id, archived: Boolean(resource.archivedAt) })
    } catch { showToast(t('resourcePreview.libraryResourceUnavailable'), 'error') }
  }

  return <ResourcePreviewLibraryContext.Provider value={viewLibraryResource}><main className="daily-shell">
    <AppTopBar>
      <AppNavigation activeItem={activeItem} onChange={changeNavigation} />
    </AppTopBar>
    {pendingNavigation && <UnsavedChangesDialog busy={saveBeforeLeaveBusy} onKeepEditing={() => { libraryTarget.current = undefined; setPendingNavigation(null) }} onDiscard={() => { setLibraryDirty(false); setPresetEdit(null); finishNavigation(pendingNavigation); setPendingNavigation(null) }} onSave={async () => { setSaveBeforeLeaveBusy(true); try { if (await editorSave.current?.()) { setLibraryDirty(false); setPresetEdit(null); finishNavigation(pendingNavigation); setPendingNavigation(null) } } finally { setPendingNavigation(null); setSaveBeforeLeaveBusy(false) } }} />}
    {activeItem === 'projects' && isNewProjectOpen ? <NewProjectPage loadApiKeyLibrary={loadLibrary} pinSettings={libraryPinSettings} defaultSkillWriteMode={settingsPageProps.preferences?.skillWriteMode} initialProject={newProjectTarget ?? undefined} onChooseProjectFolder={onChooseProjectFolder} services={projectLibrary} initialSessions={initialSessions} onCancel={closeNewProject} onSaved={completeProjectWrite} /> : activeItem === 'projects' ? <ProjectsPage apiSettings={agentApiSettings} apiKeyImport={apiKeyImport} key={projectScopeKey} autoImportEnabled={settingsPageProps.preferences?.autoImportProjectResources} timeRange={settingsPageProps.preferences?.projectTimeRange} highlightStyles={settingsPageProps.preferences?.projectHighlightStyles} cachedResult={projectScopeChanged ? null : projectCache} filterSettingsReady={filterSettingsReady} uiState={projectUiState} uiStateReady={projectUiStateReady} onUiStateChange={setPersistedProjectUiState} onCache={setProjectCache} onClearSessionCache={clearProjectSessionCache} onSessionCache={cacheProjectSessions} projectLibrary={projectLibrary} services={projectDiscovery} sessionCache={projectSessionCache} sessionCacheVersion={projectSessionCacheVersion} sessions={projectSessions} filterStates={filterSettings.states} onFilterStateChange={setProjectFilterState} onEditProject={(project) => project.path && openNewProject({ agentId: project.agentId, path: project.path })} onNewProject={() => openNewProject()} onRevealProjectFolder={onRevealProjectFolder} /> : activeItem === 'agents' && agentEdit && agentServices ? <NewProjectPage loadApiKeyLibrary={loadLibrary} pinSettings={libraryPinSettings} defaultSkillWriteMode={settingsPageProps.preferences?.skillWriteMode} scope="user" initialProject={agentEdit} services={agentServices} initialSessions={initialSessions} onChooseProjectFolder={onChooseProjectFolder} onCancel={() => setAgentEdit(null)} onSaved={() => setAgentEdit(null)} /> : activeItem === 'agents' ? <AgentsPage apiSettings={agentApiSettings} apiKeyImport={apiKeyImport} key={agentPageRevision} navigationGuardRef={agentNavigationGuard} pinSettings={libraryPinSettings} autoImport={userAutoImport} maintenance={userMaintenance} autoImportEnabled={settingsPageProps.preferences?.autoImportProjectResources} sharedSkills={sharedSkills} defaultSkillMode={settingsPageProps.preferences?.skillWriteMode} pluginServices={agentConfiguration} checkLaunchCommand={checkLaunchCommand} loadOverview={loadAgentOverview} initialAgentId={selectedAgentId} onSelectedAgentChange={setSelectedAgentId} onEdit={(agentId, path) => { setSelectedAgentId(agentId); setAgentEdit({ agentId, path }) }} config={agentConfig} activeAgentIds={activeAgentIds} refreshAgents={refreshAgents} discoveryBusy={discoveryBusy} discoveryError={discoveryError} load={loadAgentInstallations} checkLatestVersion={checkLatestVersion} onRevealConfigRoot={onRevealAgentConfigRoot} backupDirectory={backupDirectory} onOpenBackupDirectory={onOpenBackupDirectory} /> : activeItem === 'library' && presetEdit && projectLibrary.presetEditor ? <NewProjectPage mode="preset" agentConfig={agentConfig} presetId={presetEdit.presetId} services={projectLibrary.presetEditor} pinSettings={libraryPinSettings} defaultSkillWriteMode={settingsPageProps.preferences?.skillWriteMode} onDirtyChange={setLibraryDirty} onBusyChange={setPresetEditorBusy} onCancel={() => { setPresetEdit(null); setLibraryDirty(false); setLibraryRevision(value => value + 1) }} /> : activeItem === 'library' ? <LibraryPage dismissedUnavailableKey={dismissedLibraryUnavailableKey} onDismissUnavailable={setDismissedLibraryUnavailableKey} selection={librarySelection} onSelectionChange={setLibrarySelection} onNewPreset={projectLibrary.presetEditor ? () => setPresetEdit({}) : undefined} onEditPreset={projectLibrary.presetEditor ? presetId => setPresetEdit({ presetId }) : undefined} onPluginScan={pluginScan ? () => setPluginScanOpen(true) : undefined} resourceDelete={resourceDelete} setArchive={setLibraryArchive} updatePresetDetails={updatePresetDetails} removeEntry={removeLibraryEntry} fetchApiModels={apiKeyImport?.fetchModels} readApiKeyValue={apiKeyImport?.readValue} updateApiKeyNote={apiKeyImport?.updateNote} updateApiKeyName={apiKeyImport?.updateName} onAddApiKey={apiKeyImport ? () => setApiKeyOpen(true) : undefined} key={libraryRevision} onImportSkill={skillImport ? () => setImportOpen(true) : undefined} copyResource={copyResource} pinSettings={libraryPinSettings} readPluginFiles={readPluginFiles} mcpServices={mcpServices} instructionServices={instructionServices} onDirtyChange={setLibraryDirty} saveLibraryNote={saveLibraryNote} saveLibraryTags={saveLibraryTags} onRevealLibraryPath={onRevealLibraryPath} agentConfig={agentConfig} load={loadLibrary} readLibraryTree={readLibraryTree} /> : activeItem === 'setting' ? <SettingsPage {...settingsPageProps} /> : <HomePage onProjects={() => changeNavigation('projects')} onPluginScan={pluginScan ? () => setPluginScanOpen(true) : undefined} onAddApiKey={apiKeyImport ? () => setApiKeyOpen(true) : undefined} onImportSkill={skillImport ? () => setImportOpen(true) : undefined} agentConfig={agentConfig} onNewProject={() => { setActiveItem('projects'); openNewProject() }} onLibrary={() => changeNavigation('library')} onAgents={() => changeNavigation('agents')} />}
    {pluginScanOpen && pluginScan && <PluginScanDialog services={pluginScan} agents={activeAgentIds ?? []} config={agentConfig} onClose={() => setPluginScanOpen(false)} onImported={() => setLibraryRevision(value => value + 1)} />}
    {apiKeyOpen && apiKeyImport && <ApiKeyDialog services={apiKeyImport} onClose={() => setApiKeyOpen(false)} onSaved={result => { setLibraryRevision(v => v + 1); showToast(t('apiKeyImport.saved', { name: result.displayName, value: result.maskedValue }), 'success') }} />}
    <StatusToast notification={notification} onDismiss={dismissToast} />
    {importOpen && skillImport && <SkillImportDialog services={skillImport} onClose={() => setImportOpen(false)} onImported={() => setLibraryRevision(v => v + 1)} />}
  </main></ResourcePreviewLibraryContext.Provider>
}
