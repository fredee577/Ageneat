import { createNativeMcpServices } from '../application/native-mcp'
import { scopeImportRules } from '../application/agent-capabilities'
import { defaultPreferences } from '../contracts/preferences'
import { createPluginChildrenServices } from '../application/plugin-children'
import { PluginChildrenContext } from '../ui/components/plugin-package'
import { attachEditContextMenu } from './edit-context-menu'
import { createAdapterRegistry as createApiSlotAdapters } from './adapter-registry'
import { createAgentApiSettings } from '../application/agent-api-settings'
import { createPluginRemovalServices } from '../application/plugin-removal'
import { mcpProbe } from './mcp-probe'
import { createPresetEditorServices } from '../application/preset-editor'
import { createMcpLibraryServices } from '../application/library-mcp-import'
import { createPluginScanServices } from '../application/plugin-scan'
import { createResourceDeleteServices } from '../application/library-resource-delete'
import { removeLibraryEntry, updatePresetDetails } from '../application/library-browser'
import { createAutoRelink } from '../application/auto-relink'
import { createResourceDiscovery } from '../application/resource-discovery'
import { createProjectModifiedCache } from '../application/project-modified-cache'
import { createProjectResourceMaintenance } from '../application/project-resource-maintenance'
import { createProjectAutoManage } from '../application/project-auto-manage'
import { activeAgentIds, createDailyAgentDiscovery } from '../application/daily-agent-discovery'
import { CloseButton } from '../ui/components/close-button'
import { createApiKeyImportServices } from '../application/api-key-import'
import { openUrl } from '@tauri-apps/plugin-opener'
import { skillImportServices } from './skill-import-services'
import { createSharedSkillsServices } from '../application/shared-skills'
import { SharedSkillAdapter } from '../adapters/shared-skill-source/adapter'
import { NativeInstructionContext } from '../ui/components/native-instruction-dialog'
import { EditorSaveProvider } from '../ui/components/unsaved-changes-dialog'
import { createNativeInstructionServices } from '../application/native-instruction'
import { copyLibraryResource } from '../application/resource-copy'
import { ResourcePreviewModeContext, ResourcePreviewReaderContext, ResourcePreviewRevealContext, ResourcePreviewLoaderContext } from '../ui/components/resource-preview-card'
import { createResourcePreviewReader, createResourcePreviewRevealer, createResourcePreviewLoader } from '../application/resource-preview'
import { createProjectAutoImport } from '../application/project-auto-import'
import { createExistingProjectServices } from '../application/project-existing'
import { loadResourceUsage } from '../application/resource-usage'
import { createUserPluginAutoImport } from '../application/user-plugin-auto-import'
import { createUserPluginServices } from '../application/user-plugin'
import { createProjectPluginServices } from '../application/project-plugin'
import { createLaunchCommandChecker } from '../application/check-agent-launch'
import i18n from '../ui/i18n'
import { createScheduledVersionChecker } from '../application/cli-version-schedule'
import { cliVersionCache } from './cli-version-cache'
import { createPreferenceServices } from '../application/preferences'
import type { Preferences } from '../contracts/preferences'
import { loadInstructionDraft, loadInstructionFiles } from '../application/project-library'
import { instructionOverviewResources } from '../application/instruction-overview'
import { loadPluginFiles, createPluginPreviewPathResolver } from '../application/plugin-files'
import { createInstructionServices } from '../application/library-instruction'
import { loadLibraryBrowser, saveLibraryResourceNote, saveLibraryResourceTags } from '../application/library-browser'
import { resourcePickerResources } from '../application/project-library'
import { createAgentConfigurationServices } from '../application/agent-configuration'
import { DiscoveryResults } from '../ui/features/agent-discovery/discovery-results'
import { OperationErrorModal } from '../ui/components/operation-error-modal'
import { agentConfig } from './agent-config'
import { correctEdition, saveDiscoveredAgents } from '../application/find-installed-agents'
import type { AgentId, ExecutableAgentId } from '../domain/agent'
import { createProjectWriteServices } from '../application/project-write'
import { prepareProjectFolder } from '../application/project-folder'
import { preparePreset, savePreset } from '../application/preset-workflow'
import { loadProjectLibrary } from '../application/project-library'
import { completeInitializationWithSharedSkills, loadInitialization, completeMissingRootInitialization, discoverInitializationAgents, initializationOrganizeOptions, setInitializationStage as persistInitializationStage } from '../application/initialization-workflow'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LogicalSize } from '@tauri-apps/api/dpi'
import { homeDir, join } from '@tauri-apps/api/path'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { DiscoveredAgent } from '../application/find-installed-agents'
import { openLocalFile, revealLocalFile } from '../application/local-file-actions'
import { runDiscoveredAgentScans, planDiscoveredAgentScans, onlyMissingConfigRoots, emptyScanReport, type ScanState } from '../application/scan-workflow'
import { ActionDialog } from '../ui/components/action-dialog'
import { discardPreparedBackup } from '../application/discard-prepared-backup'
import { prepareBatchNewInstruction } from '../application/new-instruction-prepare'
import { createBatchSessionLoadSummaries, refreshInstructionSummaries, type SessionLoadSummary } from '../application/session-load-summary'
import type { InitialPresetSummary } from '../application/create-initial-presets'
import type { AppError } from '../contracts/app-error'
import type { InitializationStatus } from '../contracts/initialization'
import type { ScanReport, ScanResourceKind } from '../contracts/scan-result'
import { createAdapterRegistry, createScanAdapterRegistry } from './adapter-registry'
import { createResourceSourceRegistry } from './resource-source-registry'
import { TauriNativeGateway } from './tauri-client'
import { agentDefinitions } from '../domain/agent'
import { ScanReportView } from '../ui/features/resource-scan/scan-report'
import type { OrganizeSelection } from '../ui/features/resource-scan/scan-report'
import { BackupStep, type OrganizeHeaderStatus } from '../ui/features/organize/backup-step'
import { NewInstructionStep } from '../ui/features/new-instruction/new-instruction-step'
import { DoneStep } from '../ui/features/done/done-step'
import { DailyShell } from '../ui/features/daily/daily-shell'
import { createProjectDiscoveryServices } from '../application/project-discovery'
import { createProjectSessionServices } from '../application/project-session'
import { createInitialSessionServices } from '../application/initial-session'
import { executableAgentIds } from '../domain/agent'
import { Devtool } from './devtool'
import { LoadingDots } from '../ui/components/loading-dots'
import { AppTopBar } from '../ui/components/app-top-bar'
import { Button } from '../ui/components/button'
import { Modal } from '../ui/components/modal'
import { builtInResourcePolicies, loadResourcePolicies } from './resource-policy-services'
import { loadProjectListFilterSettings, saveProjectListFilterSettings } from './project-filter-settings'
import { loadProjectUiState, saveProjectUiState } from './project-ui-state'
import { loadWindowSettings, saveWindowSettings } from './window-settings'
import { createLatestVersionChecker } from '../application/agent-version-check'
import { isScanKindEnabled, isScanKindFullyEnabled } from '../application/resource-policy'
import type { ResourcePolicies } from '../contracts/resource-policy'
import type { NativeGateway } from '../application/ports/native-gateway'

type DiscoveryState =
  | { kind: 'finding' }
  | { kind: 'ready'; agents: DiscoveredAgent[] }
  | { kind: 'error'; error: AppError }

type ApplicationMode = 'checking' | 'initialization' | 'daily'
type InterruptedOrganizeBackup = { backupId: string, backupPath: string }


function isTauriWindow(): boolean {
  return '__TAURI_INTERNALS__' in window
}

const agentTranslationKeys = {
  claude: { name: 'initialization.agents.claude', icon: '/asset/agentlogo/claude.svg' },
  codex: { name: 'initialization.agents.codex', icon: '/asset/agentlogo/openai.svg' },
  pi: { name: 'initialization.agents.pi', icon: '/asset/agentlogo/pi.svg' },
  hermesAgent: { name: 'initialization.agents.hermesAgent', icon: '/asset/agentlogo/hermes.svg' },
} as const

const supportedAgents = agentDefinitions.filter((agent) => createScanAdapterRegistry().has(agent.id))

export function AppShell() {
  const { t } = useTranslation()
  useEffect(() => attachEditContextMenu({ copy: t('editContextMenu.copy'), paste: t('editContextMenu.paste') }), [t])
  const [applicationMode, setApplicationMode] = useState<ApplicationMode>('checking')
  const [revealedDiscoveryCount, setRevealedDiscoveryCount] = useState(0)
  const [findingErrors, setFindingErrors] = useState<AppError[]>([])
  const [savingDiscovery, setSavingDiscovery] = useState(false)
  const [discoveryState, setDiscoveryState] = useState<DiscoveryState>({ kind: 'finding' })
  const [discoveryRunVersion, setDiscoveryRunVersion] = useState(0)
  // 各 Agent 同级保存扫描状态，整理目标单独选择。 / Store peer scan states; select the organization target separately.
  const [agentScanStates, setAgentScanStates] = useState<Partial<Record<AgentId, ScanState>>>({})
  const [scanErrors, setScanErrors] = useState<Partial<Record<AgentId, AppError>>>({})
  const [scanError, setScanError] = useState<AppError | null>(null)
  const [resourcePolicies, setResourcePolicies] = useState<ResourcePolicies>(builtInResourcePolicies)

  const [scanningAllAgents, setScanningAllAgents] = useState(false)
  const [dismissedInitializationError, setDismissedInitializationError] = useState<AppError | null>(null)
  const [isScopeTipsVisible, setScopeTipsVisible] = useState(true)
  const [isOrganizing, setOrganizing] = useState(false)
  const [isOrganizeReminderVisible, setOrganizeReminderVisible] = useState(false)
  const [hasAcknowledgedOrganizeReminder, setOrganizeReminderAcknowledged] = useState(false)
  const [organizeHeaderStatus, setOrganizeHeaderStatus] = useState<OrganizeHeaderStatus>('prechecking')
  const [newInstructionState, setNewInstructionState] = useState<'inactive' | 'active' | 'done'>('inactive')
  const [organizeSelections, setOrganizeSelections] = useState<OrganizeSelection[]>([])
  // 共享 Skill 独立选择，避免 Custom mode 将未选共享资源误判为迁移。 / Select shared Skills independently so Custom mode does not move unselected shared resources.
  const [sharedSkillsSelected, setSharedSkillsSelected] = useState(false)
  const [lastBackupId, setLastBackupId] = useState<string | null>(null)
  const [sessionLoadSummaries, setSessionLoadSummaries] = useState<SessionLoadSummary[]>([])
  const [initialPresetSummary, setInitialPresetSummary] = useState<InitialPresetSummary | null>(null)
  const [initializationRecoveryError, setInitializationRecoveryError] = useState<AppError | null>(null)
  const [isRecoveryBlocked, setRecoveryBlocked] = useState(false)
  const [interruptedOrganizeBackup, setInterruptedOrganizeBackup] = useState<InterruptedOrganizeBackup | null>(null)
  const [isConfirmingOrganizeRecovery, setConfirmingOrganizeRecovery] = useState(false)
  // Done 页持久化成功后才完成 Step 5 / Step 5 completes only after Done persistence succeeds.
  const [initializationCompletionState, setInitializationCompletionState] = useState<'idle' | 'finishing' | 'done'>('idle')
  const scanRunId = useRef(0)
  const completionWriteStarted = useRef(false)
  const nativeGateway = useMemo(() => new TauriNativeGateway(), [])
  const [backupDirectory, setBackupDirectory] = useState<string | null>(null)
  useEffect(() => {
    if (applicationMode !== 'daily') return
    let active = true
    void homeDir().then(home => join(home, '.ageneat', 'backups')).then(path => {
      if (active) setBackupDirectory(path)
    }).catch(() => { if (active) setBackupDirectory(null) })
    return () => { active = false }
  }, [applicationMode])
  const preferenceServices = useMemo(() => createPreferenceServices(nativeGateway), [nativeGateway])
  const [preferences, setPreferences] = useState<Preferences | null>(null)
  const [preferencesError, setPreferencesError] = useState(false)
  const reloadPreferences = useCallback(() => {
    setPreferencesError(false)
    void preferenceServices.load().then(result => { if (result.ok) setPreferences(result.value); else setPreferencesError(true) })
  }, [preferenceServices])
  useEffect(() => { reloadPreferences() }, [reloadPreferences])
  const savePreferences = useCallback(async (value: Preferences) => {
    const result = await preferenceServices.save(value)
    if (result.ok) setPreferences(result.value)
    return result
  }, [preferenceServices])
  useEffect(() => {
    if (preferences) {
      void i18n.changeLanguage(preferences.locale)
      document.documentElement.lang = preferences.locale
    }
  }, [preferences?.locale])
  const settingsPageProps = { preferences, error: preferencesError, onRetry: reloadPreferences, onSave: savePreferences }
  const windowSize = useWindowSize(nativeGateway)
  const adapterRegistry = useMemo(() => createAdapterRegistry(), [])
  const checkLaunchCommand = useMemo(() => createLaunchCommandChecker(adapterRegistry, nativeGateway), [adapterRegistry, nativeGateway])
  const checkLatestVersion = useMemo(() => createScheduledVersionChecker(createLatestVersionChecker(adapterRegistry, (source) => nativeGateway.checkLatestVersion?.(source) ?? Promise.resolve({ ok: false, error: { code: 'unsupported', params: {} } })), preferenceServices.load, cliVersionCache), [adapterRegistry, nativeGateway, preferenceServices])
  useEffect(() => {
    if (applicationMode !== 'daily' || !preferences) return
    const check = () => { if (!document.hidden) for (const id of executableAgentIds) void checkLatestVersion(id).catch(() => {}) }
    check()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [applicationMode, preferences, checkLatestVersion])
  const scanAdapterRegistry = useMemo(() => createScanAdapterRegistry(), [])
  const dailyDiscovery = useMemo(() => createDailyAgentDiscovery(nativeGateway, scanAdapterRegistry, agentConfig), [nativeGateway, scanAdapterRegistry])
  const [dailyInstallations, setDailyInstallations] = useState<import('../contracts/agent-discovery').AgentInstallations>({})
  const [discoveryBusy, setDiscoveryBusy] = useState(false)
  const [discoveryError, setDiscoveryError] = useState<import('../contracts/app-error').AppError | null>(null)
  const refreshAgents = useCallback(async () => {
    setDiscoveryBusy(true)
    const result = await dailyDiscovery.refresh()
    if (result.ok) { setDailyInstallations(result.value); setDiscoveryError(null) }
    else setDiscoveryError(result.error)
    setDiscoveryBusy(false)
    return result
  }, [dailyDiscovery])
  useEffect(() => {
    if (applicationMode !== 'daily') return
    setDiscoveryBusy(true)
    let active = true
    void (async () => {
      const saved = await nativeGateway.readAgentInstallations?.().catch(() => undefined)
      if (!active) return
      if (saved?.ok) setDailyInstallations(saved.value)
      await refreshAgents()
    })()
    return () => { active = false }
  }, [applicationMode, nativeGateway, refreshAgents])
  const dailyAgentIds = useMemo(() => activeAgentIds(dailyInstallations), [dailyInstallations])
  const loadDailyInstallations = useCallback(async () => ({ ok: true as const, value: dailyInstallations }), [dailyInstallations])
  const projectSessions = useMemo(() => createProjectSessionServices(adapterRegistry, nativeGateway), [adapterRegistry, nativeGateway])
  const initialSessions = useMemo(() => createInitialSessionServices(adapterRegistry, {
    launchInitialSession: (request) => nativeGateway.launchInitialSession?.(request) ?? Promise.resolve({ ok: false, error: { code: 'unsupported', params: {} } }),
    readProjectHistory: (request) => nativeGateway.readProjectHistory(request),
  }), [adapterRegistry, nativeGateway])
  const projectResources = useMemo(() => createResourceDiscovery({
    scan: (request, lockOnly) => nativeGateway.discoverConfigurationResources(request, false, lockOnly),
    readMetrics: (request, paths) => nativeGateway.readSkillDisplayMetrics(request, false, paths),
    readLibrary: () => nativeGateway.readLibrary(),
  }, agent => {
    const adapter = adapterRegistry.get(agent)
    return scopeImportRules(adapterRegistry, agent, 'project', adapter?.projectImportPaths && adapter.discoverProjectImports ? { paths: adapter.projectImportPaths, discover: scan => adapter.discoverProjectImports!(scan) } : undefined)
  }), [adapterRegistry, nativeGateway])
  const userResources = useMemo(() => createResourceDiscovery({
    scan: (request, lockOnly) => nativeGateway.discoverConfigurationResources(request, true, lockOnly),
    readMetrics: (request, paths) => nativeGateway.readSkillDisplayMetrics(request, true, paths),
    readLibrary: () => nativeGateway.readLibrary(),
  }, agent => {
    if (agent === 'agentsSharedSkills') return new SharedSkillAdapter().autoImportRules
    const adapter = adapterRegistry.get(agent)
    return scopeImportRules(adapterRegistry, agent, 'user', adapter?.userImportPaths && adapter.discoverProjectImports ? { paths: adapter.userImportPaths, discover: scan => adapter.discoverProjectImports!(scan) } : undefined)
  }, resourcePolicies, true), [adapterRegistry, nativeGateway, resourcePolicies])
  const agentApiSettings = useMemo(() => createAgentApiSettings(createApiSlotAdapters(), nativeGateway), [nativeGateway])
  const apiKeyImport = useMemo(() => createApiKeyImportServices(nativeGateway, openUrl), [nativeGateway])
  const sharedSkills = useMemo(() => createSharedSkillsServices(nativeGateway, new SharedSkillAdapter().rules, path => revealLocalFile({ boundary: 'sharedSkillSource', path }, nativeGateway), userResources, preferences?.showModifiedStatusInOverview ?? defaultPreferences.showModifiedStatusInOverview), [nativeGateway, userResources, preferences?.showModifiedStatusInOverview])
  const projectAutoImport = useMemo(() => createProjectAutoImport(adapterRegistry, {
    scan: request => projectResources.scan(request.path, request.agentId),
    invalidateDiscovery: projectResources.invalidate,
    silentDiscoveryErrors: true,
    readAutoImportIgnoredResources: () => nativeGateway.readAutoImportIgnoredResources(),
    readLibrary: () => nativeGateway.readLibrary(),
    importResource: (path, agent, candidate) => nativeGateway.importProjectResource!(path, agent, candidate),
  }, resourcePolicies), [adapterRegistry, nativeGateway, resourcePolicies])
  const autoImportEnabled = useRef(false)
  autoImportEnabled.current = preferences?.autoImportProjectResources ?? false
  const autoManageEnabled = useRef(false)
  autoManageEnabled.current = preferences?.autoManageProjectResources ?? false
  const autoRelinkEnabled = useRef(false)
  autoRelinkEnabled.current = preferences?.autoRelinkSkills ?? false
  const projectAutoRelink = useMemo(() => createAutoRelink(projectResources, request => nativeGateway.autoRelinkSkills(request), () => autoRelinkEnabled.current, resourcePolicies), [projectResources, nativeGateway, resourcePolicies])
  const userAutoRelink = useMemo(() => createAutoRelink(userResources, request => nativeGateway.autoRelinkSkills(request), () => autoRelinkEnabled.current, resourcePolicies, true), [userResources, nativeGateway, resourcePolicies])
  const projectAutoManage = useMemo(() => createProjectAutoManage(adapterRegistry, { inspectProjectResources: (path, agent) => nativeGateway.inspectAutoManageResources(path, agent), autoManageProject: request => nativeGateway.autoManageProject(request) }, resourcePolicies, () => autoManageEnabled.current), [adapterRegistry, nativeGateway, resourcePolicies])
  const projectMaintenance = useMemo(() => createProjectResourceMaintenance(projectAutoImport, projectAutoManage, () => ({ autoImport: autoImportEnabled.current, autoManage: autoManageEnabled.current, autoRelink: autoRelinkEnabled.current }), projectResources.scan, projectAutoRelink), [projectAutoImport, projectAutoManage, projectResources, projectAutoRelink])
  const projectDiscovery = useMemo(() => createProjectDiscoveryServices(
    dailyAgentIds.flatMap((id) => { const adapter = adapterRegistry.get(id); return adapter ? [adapter] : [] }),
    (request) => nativeGateway.readProjectHistory(request),
    (path, agentId) => nativeGateway.isProjectManaged(path, agentId),
    undefined,
    path => nativeGateway.validateProjectFolder(path),
  ), [adapterRegistry, nativeGateway, dailyAgentIds])
  const projectFilterSettings = useMemo(() => ({
    load: () => loadProjectListFilterSettings(nativeGateway),
    save: (settings: import('../contracts/project-discovery').ProjectListFilterSettings) => saveProjectListFilterSettings(settings, nativeGateway),
  }), [nativeGateway])
  const libraryPinSettings = useMemo(() => ({
    load: () => nativeGateway.readLibraryUiState!(),
    setArchiveConfirmation: (skip: boolean) => nativeGateway.setLibraryArchiveConfirmation!(skip),
    set: (id: string, pinned: boolean) => nativeGateway.setLibraryPin!(id, pinned),
  }), [nativeGateway])
  const projectUiStateSettings = useMemo(() => ({
    load: () => loadProjectUiState(nativeGateway),
    save: (state: import('../contracts/ui-state').ProjectUiState) => saveProjectUiState(state, nativeGateway),
  }), [nativeGateway])
  const userPluginAutoImport = useMemo(() => createUserPluginAutoImport(adapterRegistry, nativeGateway, resourcePolicies), [adapterRegistry, nativeGateway, resourcePolicies])
  useEffect(() => { userPluginAutoImport.setEnabled(preferences?.autoImportProjectResources ?? false); return () => userPluginAutoImport.setEnabled(false) }, [userPluginAutoImport, preferences?.autoImportProjectResources])
  const agentConfiguration = useMemo(() => (agentId: import('../domain/agent').ExecutableAgentId) => ({ ...createAgentConfigurationServices(agentId, adapterRegistry, nativeGateway, preferences?.showModifiedStatusInOverview ?? defaultPreferences.showModifiedStatusInOverview, userResources), ...createExistingProjectServices(adapterRegistry, (_path, id) => nativeGateway.inspectAgentResources(id), resourcePolicies, 'user'), ...(adapterRegistry.resourceCapability(agentId, 'user', 'plugin') && adapterRegistry.get(agentId)?.validatePluginAvailability ? { ...createUserPluginServices(agentId, adapterRegistry, nativeGateway, resourcePolicies, (report, overview) => { void userPluginAutoImport.discover(report, overview) }), subscribePluginAutoImport: (listener: (state: import('../application/user-plugin-auto-import').PluginAutoImportState) => void) => userPluginAutoImport.subscribe(agentId, listener) } : {}), supportsApiConfiguration: (id: import('../domain/agent').AgentId, scope: import('../contracts/project-write').ConfigurationScope) => adapterRegistry.get(id)?.apiConfiguration?.supportedScopes.includes(scope) ?? false, pickerResources: (id: import('../domain/agent').AgentId, resources: readonly import('../contracts/library').LibraryResource[]) => resourcePickerResources(agentConfig, id, resources, 'user') }), [adapterRegistry, nativeGateway, resourcePolicies, preferences?.showModifiedStatusInOverview, userResources, userPluginAutoImport])
  const mcpServices = useMemo(() => createMcpLibraryServices(nativeGateway, mcpProbe), [nativeGateway])
  const nativeInstructionServices = useMemo(() => { const services = createNativeInstructionServices(nativeGateway, target => revealLocalFile({ boundary: target.scope === 'user' ? 'userScan' : 'projectFolder', path: target.filePath }, nativeGateway), agentId => adapterRegistry.get(agentId)?.instructionTypes ?? []); return { ...services, mcp: (name: string) => createNativeMcpServices(name, adapterRegistry, nativeGateway, services.reveal, () => { userResources.invalidate(); projectResources.invalidate() }) } }, [nativeGateway, adapterRegistry, userResources, projectResources])
  const instructionServices = useMemo(() => createInstructionServices(nativeGateway), [nativeGateway])
  const pluginChildrenServices = useMemo(() => createPluginChildrenServices(adapterRegistry, nativeGateway, resourcePolicies), [adapterRegistry, nativeGateway, resourcePolicies])
  const readPluginFiles = useMemo(() => (id: string, path: string) => loadPluginFiles(id, path, adapterRegistry, nativeGateway), [adapterRegistry, nativeGateway])
  const readLibraryTree = useMemo(() => (id: string, path: string) => nativeGateway.readLibraryTree!(id, path), [nativeGateway])
  const loadLibrary = useMemo(() => async () => {
    const [library, usage] = await Promise.all([loadLibraryBrowser(() => nativeGateway.readLibrary(), () => nativeGateway.listApiKeys!()), loadResourceUsage(nativeGateway, adapterRegistry)])
    if (!library.ok) return library
    return { ok: true as const, value: { ...library.value, usage: usage.ok ? usage.value : { byResourceId: {}, incomplete: true, issues: [{ path: '', reason: 'readFailed' as const }] } } }
  }, [nativeGateway, adapterRegistry])
  const previewRevealer = useMemo(() => createResourcePreviewRevealer(reference => revealLocalFile(reference, nativeGateway)), [nativeGateway])
  const previewReader = useMemo(() => createResourcePreviewReader(adapterRegistry, request => nativeGateway.readResourcePreview!(request)), [adapterRegistry, nativeGateway])
  const previewLoader = useMemo(() => createResourcePreviewLoader(() => nativeGateway.readLibrary(), previewReader, (id, path) => nativeGateway.readPluginSource(id, path), createPluginPreviewPathResolver(adapterRegistry, nativeGateway)), [nativeGateway, previewReader, adapterRegistry])
  const userAutoImport = useMemo(() => createProjectAutoImport(adapterRegistry, {
    scan: request => userResources.scan(request.path, request.agentId),
    invalidateDiscovery: (path, agent) => { userResources.invalidate(path, agent); userPluginAutoImport.reset() },
    silentDiscoveryErrors: true,
    readAutoImportIgnoredResources: () => nativeGateway.readAutoImportIgnoredResources(),
    readLibrary: () => nativeGateway.readLibrary(),
    importResource: (_path, agent, candidate) => nativeGateway.importUserResource(agent, candidate),
  }, resourcePolicies, agent => {
    if (agent === 'agentsSharedSkills') return new SharedSkillAdapter().autoImportRules
    const adapter = adapterRegistry.get(agent)
    return scopeImportRules(adapterRegistry, agent, 'user', adapter?.userImportPaths && adapter.discoverProjectImports ? { paths: adapter.userImportPaths, discover: scan => adapter.discoverProjectImports!(scan) } : undefined)
  }, 'user'), [adapterRegistry, nativeGateway, resourcePolicies, userResources, userPluginAutoImport])
  const userAutoManage = useMemo(() => createProjectAutoManage(adapterRegistry, {
    inspectProjectResources: (_path, agent) => nativeGateway.inspectAutoManageResources('', agent, true),
    autoManageProject: request => nativeGateway.autoManageUser(request),
  }, resourcePolicies, () => autoManageEnabled.current, { scope: 'user', shared: { skillRoot: new SharedSkillAdapter().autoImportRules.paths.skillRoot, inspect: new SharedSkillAdapter().rules.inspect } }), [adapterRegistry, nativeGateway, resourcePolicies])
  const userMaintenance = useMemo(() => createProjectResourceMaintenance(userAutoImport, userAutoManage, () => ({ autoImport: autoImportEnabled.current, autoManage: autoManageEnabled.current, autoRelink: autoRelinkEnabled.current }), userResources.scan, userAutoRelink), [userAutoImport, userAutoManage, userResources, userAutoRelink])
  useEffect(() => { userAutoImport.setEnabled(preferences?.autoImportProjectResources ?? false); return () => userAutoImport.setEnabled(false) }, [userAutoImport, preferences?.autoImportProjectResources])
  useEffect(() => { projectAutoImport.setEnabled(preferences?.autoImportProjectResources ?? false); return () => projectAutoImport.setEnabled(false) }, [projectAutoImport, preferences?.autoImportProjectResources])
  const projectModifiedCache = useMemo(() => createProjectModifiedCache(), [projectMaintenance, preferences?.showModifiedStatusInOverview])
  const resourceDelete = useMemo(() => createResourceDeleteServices(adapterRegistry, nativeGateway, () => {
    projectResources.invalidate(); userResources.invalidate(); projectMaintenance.reset(); userMaintenance.reset(); projectModifiedCache.invalidate()
  }), [adapterRegistry, nativeGateway, projectResources, userResources, projectMaintenance, userMaintenance, projectModifiedCache])
  const pluginScan = useMemo(() => ({ ...createPluginScanServices(adapterRegistry, nativeGateway, resourcePolicies), removal: createPluginRemovalServices(adapterRegistry, nativeGateway, resourceDelete) }), [adapterRegistry, nativeGateway, resourcePolicies, resourceDelete])
  const projectLibrary = useMemo(() => ({
    discovery: projectResources,
    autoManage: projectMaintenance.run,
    resetAutoMaintenance: () => { projectMaintenance.reset(); projectModifiedCache.invalidate() },
    modifiedCache: projectModifiedCache,
    showModifiedStatusInOverview: preferences?.showModifiedStatusInOverview ?? defaultPreferences.showModifiedStatusInOverview,
    autoImport: projectAutoImport,
    pluginConfigurationPath: (agentId: import('../domain/agent').AgentId) => adapterRegistry.get(agentId)?.projectPluginConfigurationPath ?? adapterRegistry.get(agentId)?.pluginConfigurationPath,
    ...createExistingProjectServices(adapterRegistry, (path, agent) => nativeGateway.inspectProjectResources(path, agent), resourcePolicies),
    ...createProjectPluginServices(adapterRegistry, (path, agent) => nativeGateway.inspectConfiguration(path, agent, 'project', false), request => nativeGateway.writeProjectPlugin!(request), resourcePolicies, (path, agent) => nativeGateway.readProjectLock(path, agent), async agent => { const result = await nativeGateway.readUserPluginConfiguration!(agent); if (!result.ok) throw result.error; return result.value.home }),
    instructionTypes: (agentId: import('../domain/agent').AgentId) => adapterRegistry.get(agentId)?.instructionTypes ?? [],
    loadInstructionFiles: (path: string, agentId: import('../domain/agent').AgentId) => loadInstructionFiles(path, agentId, 'project', adapterRegistry, () => nativeGateway.inspectConfiguration(path, agentId, 'project')),
    loadInstructionDraft: (path: string, agentId: import('../domain/agent').AgentId) => loadInstructionDraft(path, agentId, 'project', adapterRegistry, () => nativeGateway.inspectConfiguration(path, agentId, 'project')),
    removeLockReferences: (path: string, agentId: import('../domain/agent').AgentId, ids: string[], expected: string) => nativeGateway.removeConfigurationReferences(path, agentId, 'project', ids, expected),
    prepareFolder: (path: string, agentId: import('../domain/agent').AgentId, catalog: import('../contracts/library').LibraryCatalog, overviewOnly = false, inspection?: import('../contracts/project-existing').ProjectResourceInspection) => prepareProjectFolder(path, agentId, catalog, async (folder, agent) => { if (overviewOnly && inspection) return { ok: true as const, value: inspection.lock }; const validation = await nativeGateway.validateProjectFolder(folder); return validation.ok ? nativeGateway.readProjectLock(folder, agent) : validation }, { adapter: adapterRegistry.get(agentId), scope: 'project', omitInstructions: true, checkModified: !overviewOnly || (preferences?.showModifiedStatusInOverview ?? defaultPreferences.showModifiedStatusInOverview), files: () => overviewOnly && inspection ? Promise.resolve({ ok: true as const, value: inspection.files }) : nativeGateway.inspectConfiguration(path, agentId, 'project') }),
    gitInfoExcludeAvailable: (path: string) => nativeGateway.projectGitInfoExcludeAvailable(path),
    loadInstructionOverview: async (path: string, agentId: import('../domain/agent').AgentId) => {
      if (!adapterRegistry.resourceCapability(agentId, 'project', 'instruction')) return { ok: true as const, value: [] }
      const result = await nativeGateway.readInstructionOverview({ path, agentId, scope: 'project' })
      return result.ok ? { ok: true as const, value: instructionOverviewResources(result.value) } : result
    },
    instructionTarget: (agentId: import('../domain/agent').AgentId) => adapterRegistry.get(agentId)?.projectInstructionPath,
    ...createProjectWriteServices(adapterRegistry, nativeGateway),
    removeReadonlyPresetReferences: (id: string, checksum: string) => nativeGateway.removeReadonlyPresetReferences(id, checksum),
    preparePreset: (id: string, agentId?: import('../domain/agent').AgentId) => preparePreset(id, adapterRegistry, () => nativeGateway.readLibrary(), (id, path) => nativeGateway.readPluginSource!(id, path), agentId),
    presetEditor: createPresetEditorServices(adapterRegistry, () => nativeGateway.readLibrary(), request => nativeGateway.savePreset(request)),
    savePreset: (input: import('../application/preset-workflow').PresetSaveInput) => savePreset(input, adapterRegistry, () => nativeGateway.readLibrary(), (request) => nativeGateway.savePreset(request)),
    supportsApiConfiguration: (id: import('../domain/agent').AgentId, scope: import('../contracts/project-write').ConfigurationScope) => adapterRegistry.get(id)?.apiConfiguration?.supportedScopes.includes(scope) ?? false, pickerResources: (id: import('../domain/agent').AgentId, resources: readonly import('../contracts/library').LibraryResource[]) => resourcePickerResources(agentConfig, id, resources),
    loadResources: (agentId: import('../domain/agent').AgentId) => loadProjectLibrary(agentId, adapterRegistry, () => nativeGateway.readLibrary(), (id, path) => nativeGateway.readPluginSource!(id, path)),
  }), [adapterRegistry, nativeGateway, resourcePolicies, projectAutoImport, projectMaintenance, projectModifiedCache, preferences?.autoManageProjectResources, preferences?.autoImportProjectResources])
  const resourceSourceRegistry = useMemo(() => createResourceSourceRegistry(), [])

  useEffect(() => {
    let active = true

    void (async () => {
      const result = await loadInitialization(nativeGateway)
      if (!active) return
      if (!result.ok) {
        setInitializationRecoveryError(result.error)
        setRecoveryBlocked(true)
        setApplicationMode('initialization')
        return
      }
      if (result.value.status === 'done') {
        setApplicationMode('daily')
        return
      }
      if (result.value.status === 'organize') {
        // 整理中断会改动原生资源，必须由用户确认后才执行回滚。 / Organize interruption mutates native resources, so recovery requires user confirmation.
        const backupId = result.value.backupId ?? 'unknown'
        setInterruptedOrganizeBackup({
          backupId,
          backupPath: result.value.backupPath ?? `~/.ageneat/backups/${backupId}`,
        })
        setRecoveryBlocked(true)
        setApplicationMode('initialization')
        return
      }
      if (result.value.status === 'newInstruction') {
        // 已跨过查找阶段，恢复页面时仅标记完成，避免重新扫描 Agent。 / Agent discovery already finished, so mark it complete without scanning again.
        setDiscoveryState({ kind: 'ready', agents: [] })
        setAgentScanStates({ [supportedAgents[0].id]: { kind: 'ready', failures: [], report: emptyScanReport(true, supportedAgents[0].id) } })
        setOrganizing(true)
        setNewInstructionState('active')
      }
      setApplicationMode('initialization')
    })()

    return () => {
      active = false
    }
  }, [nativeGateway])

  useEffect(() => {
    // 新指令及 Done 阶段均已结束发现，禁止覆盖持久化状态。 / Discovery has ended in both new-instruction and Done stages; preserve persisted status.
    if (applicationMode !== 'initialization' || newInstructionState !== 'inactive' || isRecoveryBlocked) return
    let active = true
    setFindingErrors([])
    setRevealedDiscoveryCount(0)
    setDiscoveryState({ kind: 'finding' })

    void (async () => {
      const [discovery] = await Promise.all([
        discoverInitializationAgents(nativeGateway, scanAdapterRegistry, agentConfig, () => !active),
        waitFor(2_500),
      ])
      if (!active) return
      if (discovery.kind === 'stageError') {
        setInitializationRecoveryError(discovery.error)
        return
      }
      const result = discovery.result
      setDiscoveryState(result.ok ? { kind: 'ready', agents: result.value } : { kind: 'error', error: result.error })
      if (result.ok) {
        // 检测完成后按单元格揭示结果；仅控制展示，不延迟检测或保存。 / Reveal cells after discovery; this affects presentation only.
        const itemCount = result.value.length * 3
        for (let index = 0; index < itemCount; index += 1) {
          await waitFor(450)
          if (!active) return
          setRevealedDiscoveryCount(index + 1)
        }
        setFindingErrors([...(discovery.saveError ? [discovery.saveError] : []), ...result.value.flatMap(agent => agent.directoryError ? [agent.directoryError] : [])])
      }
      else setFindingErrors([result.error])
    })()

    return () => {
      active = false
    }
  }, [scanAdapterRegistry, applicationMode, discoveryRunVersion, isRecoveryBlocked, nativeGateway, newInstructionState])

  const setInitializationStage = (status: InitializationStatus, backupId?: string) => persistInitializationStage(nativeGateway, status, backupId)

  const confirmOrganizeRecovery = async () => {
    if (isConfirmingOrganizeRecovery || !nativeGateway.recoverInterruptedInitialization) return
    setConfirmingOrganizeRecovery(true)
    const recovered = await nativeGateway.recoverInterruptedInitialization()
    setConfirmingOrganizeRecovery(false)
    if (!recovered.ok) {
      setInitializationRecoveryError(recovered.error)
      return
    }
    setInterruptedOrganizeBackup(null)
    setInitializationRecoveryError(null)
    setDiscoveryState({ kind: 'finding' })
    setAgentScanStates({})
    setScanErrors({})
    setRecoveryBlocked(false)
  }

  const discoveredAgents = discoveryState.kind === 'ready' ? discoveryState.agents : []
  const scanPlan = planDiscoveredAgentScans(discoveredAgents)
  const isFinding = discoveryState.kind === 'finding'
  const scanAgentIds = scanPlan.map(target => target.agentId)
  const canStartScan = scanAgentIds.length > 0
  const organizeAgentIds = (Object.keys(agentScanStates) as AgentId[]).filter((id) => adapterRegistry.has(id) && agentScanStates[id]?.kind === 'ready' && !scanErrors[id])
  const scanStates = Object.values(agentScanStates)
  const allConfigRootsMissing = onlyMissingConfigRoots(scanStates)
  const sharedSkillReport = scanStates.flatMap((state) => 'sharedSkillReport' in state && state.sharedSkillReport ? [state.sharedSkillReport] : []).at(-1)
  const sharedSkillError = scanStates.flatMap((state) => 'sharedSkillError' in state && state.sharedSkillError ? [state.sharedSkillError] : []).at(-1)
  const initializationError = scanError ?? initializationRecoveryError
  const organizeReports = organizeAgentIds.flatMap((agentId) => {
    const selectedKinds = organizeSelections.find(selection => selection.agentId === agentId)?.selectedKinds ?? []
    const state = agentScanStates[agentId]
    return state?.kind === 'ready' ? [{ report: state.report, selectedKinds }] : []
  })
  const instructionUnknownAgentIds = scanAgentIds.filter(agentId => {
    const state = agentScanStates[agentId]
    return state?.kind !== 'ready' || !isScanKindFullyEnabled(agentId, 'instruction', resourcePolicies)
      || state.failures.some(failure => failure.kind === 'instruction')
  })
  const selectedOrganizeReports = organizeReports.filter(item => item.selectedKinds.length > 0)
  const newInstructionReports = selectedOrganizeReports.length ? selectedOrganizeReports : organizeReports
  const backupAgentIds = selectedOrganizeReports.length
    ? [...selectedOrganizeReports.map((item) => item.report.agentId), ...(sharedSkillReport?.agentsRootAvailable ? ['agentsSharedSkills' as const] : [])]
    : []
  const initializationHeaderStatus = initializationCompletionState === 'done'
    ? 'completed'
    : newInstructionState === 'active'
      ? 'settingNewInstruction'
      : isOrganizing
        ? organizeHeaderStatus
        : scanningAllAgents
          ? 'scanningResources'
          : scanStates.length > 0
            ? 'scanComplete'
            : 'findingAgents'
  const isInitializationHeaderLoading = ['findingAgents', 'scanningResources', 'prechecking', 'creatingBackup', 'organizing', 'finalCheck', 'settingNewInstruction'].includes(initializationHeaderStatus)

  const startScan = async () => {
    if (!canStartScan || savingDiscovery || scanningAllAgents || discoveryState.kind !== 'ready') return
    setSavingDiscovery(true)
    const saved = await saveDiscoveredAgents(nativeGateway, discoveryState.agents)
    if (!saved.ok) { setSavingDiscovery(false); setFindingErrors([saved.error]); return }
    const stage = await setInitializationStage('scan')
    if (!stage.ok) {
      setSavingDiscovery(false)
      setInitializationRecoveryError(stage.error)
      return
    }
    setOrganizing(false)
    setOrganizeReminderVisible(false)
    setOrganizeReminderAcknowledged(false)
    setOrganizeHeaderStatus('prechecking')
    setNewInstructionState('inactive')
    setInitializationCompletionState('idle')
    setOrganizeSelections([])
    setSharedSkillsSelected(false)
    setLastBackupId(null)
    setSessionLoadSummaries([])
    setInitialPresetSummary(null)
    completionWriteStarted.current = false
    setInitializationRecoveryError(null)
    setRecoveryBlocked(false)
    const currentScanRunId = scanRunId.current + 1
    scanRunId.current = currentScanRunId
    setScanError(null)
    setAgentScanStates(Object.fromEntries(scanPlan.map(target => [target.agentId, { kind: target.kind === 'scan' ? 'preparing' : 'configRootMissing' }])))
    setScanErrors({})
    setScanningAllAgents(true)
    setSavingDiscovery(false)
    try {
      await waitForNextPaint()
      const policies = scanPlan.some(target => target.kind === 'scan') ? await loadResourcePolicies(nativeGateway) : builtInResourcePolicies
      if (scanRunId.current !== currentScanRunId) return
      setResourcePolicies(policies)

      await runDiscoveredAgentScans(discoveredAgents, scanAdapterRegistry, resourceSourceRegistry, nativeGateway, async (agentId, state) => {
        if (scanRunId.current !== currentScanRunId) return
        setAgentScanStates((current) => ({ ...current, [agentId]: state }))
        if (state.kind === 'scanning') {
          await waitForNextPaint()
          if (state.activeSharedSkillSource || (state.activeKind === 'instruction' && !state.sharedSkillReport?.agentsRootAvailable)) await waitFor(3_000)
        } else if (state.kind === 'revealing') await waitFor(500)
      }, () => scanRunId.current !== currentScanRunId, (agentId, error) => {
        if (scanRunId.current === currentScanRunId) setScanErrors((current) => ({ ...current, [agentId]: error }))
      }, policies)
    } catch {
      if (scanRunId.current !== currentScanRunId) return
      setAgentScanStates({})
      setScanErrors({})
      setScanError({ code: 'scanFailed', params: {} })
    } finally {
      if (scanRunId.current === currentScanRunId) setScanningAllAgents(false)
    }
  }

  const returnToInitializationStep = () => {
    setSessionLoadSummaries([])
    setInitialPresetSummary(null)
    scanRunId.current += 1
    completionWriteStarted.current = false
    // 调试入口需重新触发发现流程，模拟应用首次打开。 / The debug entry restarts discovery to simulate a first app launch.
    setDiscoveryState({ kind: 'finding' })
    setDiscoveryRunVersion((current) => current + 1)
    setApplicationMode('initialization')
    setOrganizing(false)
    setOrganizeReminderVisible(false)
    setOrganizeReminderAcknowledged(false)
    setOrganizeHeaderStatus('prechecking')
    setNewInstructionState('inactive')
    setInitializationCompletionState('idle')
    setOrganizeSelections([])
    setSharedSkillsSelected(false)
    setScanError(null)
    setInitializationRecoveryError(null)
    setInterruptedOrganizeBackup(null)
    setRecoveryBlocked(false)
    setAgentScanStates({})
    setScanErrors({})
  }

  const markInitializationCompleted = async () => {
    if (!nativeGateway.completeInitialization || completionWriteStarted.current) return
    completionWriteStarted.current = true
    setInitializationCompletionState('finishing')
    const result = await completeInitializationWithSharedSkills(nativeGateway)
    if (!result.ok) {
      completionWriteStarted.current = false
      setInitializationCompletionState('idle')
      return
    }
    setInitializationCompletionState('done')
  }

  const finishMissingRootInitialization = async () => {
    if (scanningAllAgents || initializationCompletionState === 'finishing') return
    setInitializationCompletionState('finishing')
    const result = await completeMissingRootInitialization(scanStates, nativeGateway)
    if (!result.ok) {
      setInitializationCompletionState('idle')
      setFindingErrors([result.error])
      return
    }
    setInitializationCompletionState('done')
    setApplicationMode('daily')
  }

  const beginNewInstruction = () => {
    setNewInstructionState('active')
  }

  const backToScanResults = async () => {
    if (lastBackupId) {
      const discarded = await discardPreparedBackup(lastBackupId, nativeGateway)
      if (!discarded.ok) return discarded
    }
    setOrganizing(false)
    setOrganizeSelections([])
    setSharedSkillsSelected(false)
    setLastBackupId(null)
    setSessionLoadSummaries([])
    setInitialPresetSummary(null)
    setNewInstructionState('inactive')
    setOrganizeHeaderStatus('prechecking')
    setInitializationCompletionState('idle')
    return { ok: true as const, value: undefined }
  }

  const chooseProjectFolder = async (defaultPath?: string): Promise<string | null> => {
    try {
      const selectedPath = await openDialog({ defaultPath, directory: true, multiple: false })
      return typeof selectedPath === 'string' ? selectedPath : null
    } catch {
      return null
    }
  }


  const developmentTools = <Devtool gateway={nativeGateway} backupId={lastBackupId}
    onToggleLocale={async () => {
      if (!preferences) return false
      const locale = preferences.locale === 'en-US' ? 'zh-CN' : 'en-US'
      return (await savePreferences({ ...preferences, locale })).ok
    }}
    windowSize={windowSize} onBackupRestored={() => setLastBackupId(null)}
    onEnterDaily={() => setApplicationMode('daily')} onReturnToInitialization={returnToInitializationStep} />

  if (applicationMode === 'checking') return <><div className="application-loading" aria-busy="true" />{developmentTools}</>
  if (applicationMode === 'daily') return <PluginChildrenContext.Provider value={pluginChildrenServices}><ResourcePreviewModeContext.Provider value={preferences?.markdownPreviewMode ?? defaultPreferences.markdownPreviewMode}><ResourcePreviewLoaderContext.Provider value={previewLoader}><ResourcePreviewRevealContext.Provider value={previewRevealer}><ResourcePreviewReaderContext.Provider value={previewReader}><NativeInstructionContext.Provider value={nativeInstructionServices}><EditorSaveProvider><DailyShell agentApiSettings={agentApiSettings} pluginScan={pluginScan} resourceDelete={resourceDelete} setLibraryArchive={(id, archived) => nativeGateway.setLibraryArchive!(id, archived)} updatePresetDetails={(resource, field, value) => updatePresetDetails(resource, field, value, request => nativeGateway.updatePresetDetails!(request))} removeLibraryEntry={resource => removeLibraryEntry(resource, id => nativeGateway.removeLibraryEntry!(id))} apiKeyImport={apiKeyImport} skillImport={skillImportServices} userAutoImport={userAutoImport} userMaintenance={userMaintenance} sharedSkills={sharedSkills} backupDirectory={backupDirectory} onOpenBackupDirectory={path => openLocalFile({ boundary: 'ageneatBackup', path }, nativeGateway)} copyResource={(resource, name) => copyLibraryResource(resource, name, request => resource.kind === 'mcp' ? nativeGateway.copyLibraryMcp!(request) : nativeGateway.copyLibrarySkill!(request))} checkLaunchCommand={preferences?.cliCommandCheck ? checkLaunchCommand : undefined} libraryPinSettings={libraryPinSettings} settingsPageProps={settingsPageProps} readPluginFiles={readPluginFiles} mcpServices={mcpServices} instructionServices={instructionServices} agentConfiguration={agentConfiguration} agentConfig={agentConfig} loadAgentInstallations={loadDailyInstallations} activeAgentIds={dailyAgentIds} refreshAgents={refreshAgents} discoveryBusy={discoveryBusy} discoveryError={discoveryError} checkLatestVersion={checkLatestVersion} onChooseProjectFolder={chooseProjectFolder} projectLibrary={projectLibrary} projectDiscovery={projectDiscovery} projectSessions={projectSessions} initialSessions={initialSessions} projectFilterSettings={projectFilterSettings} projectUiStateSettings={projectUiStateSettings} loadLibrary={loadLibrary} readLibraryTree={readLibraryTree} saveLibraryNote={(resource, note) => saveLibraryResourceNote(resource, note, request => nativeGateway.saveLibraryNote!(request))} saveLibraryTags={(resource, tags) => saveLibraryResourceTags(resource, tags, request => nativeGateway.saveLibraryTags(request))} onRevealLibraryPath={(path) => revealLocalFile({ boundary: path.startsWith('~/.ageneat/library/') ? 'ageneatLibrary' : 'userScan', path }, nativeGateway)} onRevealProjectFolder={async (path) => (await revealLocalFile({ boundary: 'projectFolder', path }, nativeGateway)).ok} onRevealAgentConfigRoot={async (path) => (await revealLocalFile({ boundary: 'userScan', path }, nativeGateway)).ok} /></EditorSaveProvider></NativeInstructionContext.Provider>{developmentTools}</ResourcePreviewReaderContext.Provider></ResourcePreviewRevealContext.Provider></ResourcePreviewLoaderContext.Provider></ResourcePreviewModeContext.Provider></PluginChildrenContext.Provider>

  return (
    <div className="initialization-shell">
      {initializationError && initializationError !== dismissedInitializationError && <ActionDialog title={t('initialization.errorTitle')} onClose={() => setDismissedInitializationError(initializationError)} footer={<Button onClick={() => setDismissedInitializationError(initializationError)}>{t('scanReport.dismiss')}</Button>}>
        <p>{t(`errors.${initializationError.code}`)}</p>
      </ActionDialog>}
      {developmentTools}
      {interruptedOrganizeBackup && <InterruptedOrganizeRecoveryDialog
        backupPath={interruptedOrganizeBackup.backupPath}
        isConfirming={isConfirmingOrganizeRecovery}
        onConfirm={() => void confirmOrganizeRecovery()}
        onReveal={() => void revealLocalFile({ boundary: 'ageneatBackup', path: interruptedOrganizeBackup.backupPath }, nativeGateway)}
      />}
      {isOrganizeReminderVisible && <ActionDialog
        footer={<Button onClick={() => { setOrganizeReminderAcknowledged(true); setOrganizeReminderVisible(false) }}>{t('scanReport.organizeReminder.confirm')}</Button>}
        onClose={() => setOrganizeReminderVisible(false)}
        title={t('scanReport.organizeReminder.title')}
      >
        <p>{t('scanReport.organizeReminder.description')}</p>
      </ActionDialog>}
      <AppTopBar>
        <div className="initialization-status" role="status">
          {t(`initialization.headerStatuses.${initializationHeaderStatus}`)}{isInitializationHeaderLoading && <LoadingDots />}
        </div>
      </AppTopBar>

      <main className="initialization-layout" id="agents">
        <aside aria-label={t('initialization.stepsLabel')} className="initialization-steps">
          <div className="initialization-step-list">
            <Step active={scanStates.length === 0} completed={!isFinding} label={t('initialization.steps.agents')} number={1} status={isFinding ? <>{t('initialization.finding')}<LoadingDots /></> : t('initialization.done')} />
            <Step active={scanStates.length > 0} completed={!scanningAllAgents && scanStates.length > 0 && scanStates.every((state) => state.kind === 'ready' || state.kind === 'configRootMissing')} label={t('initialization.steps.scan')} number={2} status={!scanningAllAgents && scanStates.length > 0 ? (Object.keys(scanErrors).length ? t('errors.scanFailed') : t('initialization.done')) : scanStates.length === 0 ? undefined : <>{t('initialization.scanning')}<LoadingDots /></>} />
            <Step active={isOrganizing && newInstructionState === 'inactive'} completed={newInstructionState !== 'inactive'} label={t('initialization.steps.organize')} number={3} status={newInstructionState !== 'inactive' ? t('initialization.done') : isOrganizing ? <>{t('initialization.organizing')}<LoadingDots /></> : undefined} />
            <Step active={newInstructionState === 'active'} completed={newInstructionState === 'done'} label={t('initialization.steps.newInstruction')} number={4} status={newInstructionState === 'done' ? t('initialization.done') : newInstructionState === 'active' ? <>{t('initialization.setting')}<LoadingDots /></> : undefined} />
            <Step active={newInstructionState === 'done' && initializationCompletionState !== 'done'} completed={initializationCompletionState === 'done'} label={t('initialization.steps.done')} number={5} status={newInstructionState === 'done' ? initializationCompletionState === 'done' ? t('initialization.done') : <>{t('initialization.finishing')}<LoadingDots /></> : undefined} />
          </div>
          {isScopeTipsVisible && <ScopeTips onClose={() => setScopeTipsVisible(false)} />}
        </aside>

        <section aria-live="polite" className={`agent-discovery-panel${isOrganizing && newInstructionState === 'active' ? ' is-new-instruction' : ''}`}>
          {isOrganizing && newInstructionState === 'inactive' && organizeReports.length ? <BackupStep
            agentIds={backupAgentIds}
            {...initializationOrganizeOptions({
              participants: organizeReports,
              sharedSkillReport,
              sharedSkillsSelected,
              adapters: adapterRegistry,
              sources: resourceSourceRegistry,
              gateway: nativeGateway,
              resourcePolicies,
              onBackupCreated: (backup) => setLastBackupId(backup.backupId),
              onCompleted: setSessionLoadSummaries,
              instructionUnknownAgentIds,
              onInitialPresetsCreated: setInitialPresetSummary,
            })}
            initialPresetSummary={initialPresetSummary}
            onHeaderStatusChange={setOrganizeHeaderStatus}
            onRevealBackup={(path) => revealLocalFile({ boundary: 'ageneatBackup', path }, nativeGateway)}
            onRevealConflictPath={(reference) => revealLocalFile(reference, nativeGateway)}
            onBackToScan={backToScanResults}
            onContinueToNewInstruction={beginNewInstruction}
          /> : isOrganizing && newInstructionState === 'active' && newInstructionReports.length ? <NewInstructionStep
            nativeGateway={nativeGateway}
            onComplete={async ({ writtenAgentIds }) => {
              setSessionLoadSummaries(await refreshInstructionSummaries(sessionLoadSummaries, adapterRegistry, nativeGateway, writtenAgentIds))
              setNewInstructionState('done')
            }}
            onPrepare={() => prepareBatchNewInstruction(newInstructionReports.map((item) => item.report), adapterRegistry, nativeGateway)}
            onSkip={async () => {
              setSessionLoadSummaries(await refreshInstructionSummaries(sessionLoadSummaries, adapterRegistry, nativeGateway))
              setNewInstructionState('done')
            }}
          /> : isOrganizing && newInstructionState === 'done' ? <DoneStep onEnter={() => void markInitializationCompleted()} onStartAgeneat={() => setApplicationMode('daily')} summaries={sessionLoadSummaries} /> : scanStates.length > 0 && (
            <ScanReportView
              onRefresh={() => void startScan()}
              refreshing={savingDiscovery || scanningAllAgents}
              resourcePolicies={resourcePolicies}
              reports={scanAgentIds.flatMap((agentId) => {
                const state = agentScanStates[agentId]
                if (!state) return []
                return [{ skippedKinds: (['instruction', 'skill', 'mcp', 'plugin'] as const).filter((kind) => !isScanKindEnabled(agentId, kind, resourcePolicies)),
                  report: 'report' in state && state.report ? state.report : emptyScanReport(state.kind !== 'configRootMissing', agentId),
                  configRootMissing: state.kind === 'configRootMissing',
                  failures: 'failures' in state ? state.failures : [],
                  activeKind: !scanErrors[agentId] && ((state.kind === 'scanning' && !state.activeSharedSkillSource) || state.kind === 'revealing') ? state.activeKind : undefined,
                  visibleKinds: state.kind === 'ready' ? undefined : 'visibleKinds' in state ? state.visibleKinds : [], error: scanErrors[agentId] }]
              })}
              organizeAgentIds={organizeAgentIds}
              onCompleteInitialization={allConfigRootsMissing ? () => void finishMissingRootInitialization() : undefined}
              completingInitialization={initializationCompletionState === 'finishing'}
              checking={scanningAllAgents && Object.values(agentScanStates).some((state) => state.kind === 'checking')}
              scanning={scanningAllAgents}
              onRevealLocalFile={(path) => revealLocalFile({ boundary: 'userScan', path }, nativeGateway)}
              onRevealSharedSkillFile={(path) => revealLocalFile({ boundary: 'sharedSkillSource', path }, nativeGateway)}
              onOrganize={(selections, selectedSharedSkills) => {
                if (!selections.length || scanningAllAgents) return
                if (!hasAcknowledgedOrganizeReminder) {
                  setOrganizeReminderVisible(true)
                  return
                }
                setOrganizeSelections(selections)
                setSharedSkillsSelected(selectedSharedSkills)
                setLastBackupId(null)
                setSessionLoadSummaries([])
                setInitialPresetSummary(null)
                setNewInstructionState('inactive')
                setOrganizeHeaderStatus('prechecking')
                setOrganizing(true)
              }}
              onSkipOrganize={() => {
                setOrganizeSelections([])
                setSharedSkillsSelected(false)
                setLastBackupId(null)
                setSessionLoadSummaries(createBatchSessionLoadSummaries(scanAgentIds.map(agentId => {
                  const state = agentScanStates[agentId]
                  return state && 'report' in state && state.report ? state.report : emptyScanReport(false, agentId)
                }), undefined, instructionUnknownAgentIds))
                setInitialPresetSummary(null)
                setNewInstructionState('done')
                setOrganizing(true)
              }}
              sharedSkillReport={sharedSkillReport}
              sharedSkillError={sharedSkillError}
              sharedSkillScanning={scanningAllAgents && Object.entries(agentScanStates).some(([id, state]) => !scanErrors[id as AgentId] && state.kind === 'scanning' && state.activeSharedSkillSource === true)}
            />
          )}
          {scanStates.length === 0 && <div className="discovery-results-layout">
            <DiscoveryResults
              agents={discoveryState.kind === 'ready' ? discoveryState.agents : agentDefinitions.flatMap(definition => {
                const target = scanAdapterRegistry.get(definition.id)?.discovery
                return target ? [{ agentId: definition.id, configRoot: null, editions: {}, supported: true, targetRoot: `~/${target.configDirectory}` }] : []
              })}
              revealedCount={revealedDiscoveryCount} config={agentConfig} finding={isFinding} saving={savingDiscovery || discoveryState.kind === 'error'} canStart={canStartScan}
              onChange={(agentId, edition, installed) => setDiscoveryState(state => state.kind === 'ready' ? { ...state, agents: state.agents.map(agent => agent.agentId === agentId ? correctEdition(agent, edition, installed) : agent) } : state)}
              onStart={() => void startScan()}
            />
            <FooterMark />
          </div>}
          {findingErrors[0] && <OperationErrorModal error={findingErrors[0]} onClose={() => setFindingErrors(errors => errors.slice(1))} />}

        </section>
      </main>
    </div>
  )
}

function waitFor(milliseconds: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds))
}

function waitForNextPaint() {
  return new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve())
    })
  })
}

function ScopeTips({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()

  return (
    <section aria-labelledby="scope-tips-title" className="scope-tips">
      <div className="scope-tips-heading">
        <h2 id="scope-tips-title">{t('initialization.scopeTips.title')}</h2>
        <CloseButton label={t('initialization.scopeTips.close')} onClick={onClose} />
      </div>
      <div className="scope-tip-group">
        <h3>{t('initialization.scopeTips.user.title')}</h3>
        <p>{t('initialization.scopeTips.user.description')}</p>
        <p>{t('initialization.scopeTips.user.advice')}</p>
      </div>
      <div className="scope-tip-group">
        <h3>{t('initialization.scopeTips.project.title')}</h3>
        <p>{t('initialization.scopeTips.project.description')}</p>
        <p>{t('initialization.scopeTips.project.advice')}</p>
      </div>
    </section>
  )
}

function InterruptedOrganizeRecoveryDialog({ backupPath, isConfirming, onConfirm, onReveal }: { backupPath: string, isConfirming: boolean, onConfirm: () => void, onReveal: () => void }) {
  const { t } = useTranslation()

  return <Modal
    className="modal--notice"
    footer={<Button disabled={isConfirming} onClick={onConfirm}>
      {t(isConfirming ? 'initialization.interruptedOrganize.restoring' : 'initialization.interruptedOrganize.confirm')}
    </Button>}
    title={<><img alt="" src="/asset/circle-alert.svg" />{t('initialization.interruptedOrganize.title')}</>}
    titleId="interrupted-organize-title"
  >
      <p>{t('initialization.interruptedOrganize.description')}</p>
      <p>{t('initialization.interruptedOrganize.backupPath')} <Button aria-label={t('localFileActions.reveal')} className="initialization-recovery-path" onClick={onReveal} title={t('localFileActions.reveal')} variant="text">{backupPath}</Button></p>
  </Modal>
}

function useWindowSize(nativeGateway: NativeGateway) {
  const [windowSize, setWindowSize] = useState(() => ({ height: window.innerHeight, width: window.innerWidth }))

  useEffect(() => {
    if (!isTauriWindow()) {
      const updateBrowserWindowSize = () => setWindowSize({ height: window.innerHeight, width: window.innerWidth })

      window.addEventListener('resize', updateBrowserWindowSize)
      return () => window.removeEventListener('resize', updateBrowserWindowSize)
    }

    let active = true
    let unlisten: (() => void) | undefined
    let saveTimer: ReturnType<typeof setTimeout> | undefined
    const appWindow = getCurrentWindow()

    const updateNativeWindowSize = async () => {
      try {
        const [physicalSize, scaleFactor] = await Promise.all([appWindow.outerSize(), appWindow.scaleFactor()])
        const logicalSize = physicalSize.toLogical(scaleFactor)
        const size = { height: logicalSize.height, width: logicalSize.width }
        if (active) setWindowSize(size)
        return size
      } catch { return null }
    }

    const persistWindowSize = (size: { height: number; width: number }) => {
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = setTimeout(() => { void saveWindowSettings({ height: Math.round(size.height), width: Math.round(size.width) }, nativeGateway) }, 400)
    }

    void (async () => {
      const [settings, currentSize] = await Promise.all([loadWindowSettings(nativeGateway), updateNativeWindowSize()])
      if (!active) return
      if ((settings.width || settings.height) && currentSize) {
        const savedSize = new LogicalSize(settings.width ?? currentSize.width, settings.height ?? currentSize.height)
        if (Math.round(currentSize.width) !== savedSize.width || Math.round(currentSize.height) !== savedSize.height) await appWindow.setSize(savedSize)
        await updateNativeWindowSize()
      }
      const dispose = await appWindow.onResized(() => {
        void updateNativeWindowSize().then((size) => { if (size) persistWindowSize(size) })
      })
      if (active) unlisten = dispose
      else dispose()
    })()

    return () => {
      active = false
      if (saveTimer) clearTimeout(saveTimer)
      unlisten?.()
    }
  }, [nativeGateway])

  return windowSize
}

function Step({ active = false, completed = false, label, number, status }: { active?: boolean; completed?: boolean; label: string; number: number; status?: ReactNode }) {
  const { t } = useTranslation()

  return (
    <div className={`initialization-step${active ? ' is-active' : ''}${completed ? ' is-completed' : ''}`}>
      <span className="step-label">{label}</span>
      <span className="step-number">{t('initialization.stepNumber', { number })}</span>
      {status && <span className="step-status">{completed && <span aria-hidden="true" className="ui-symbol ui-symbol--check" />}{status}</span>}
    </div>
  )
}

function FooterMark() {
  const { t } = useTranslation()
  return (
    <div className="support-mark">
      <div className="support-logo-list">
        {supportedAgents.map((agent) => {
          const translation = agentTranslationKeys[agent.id]
          const agentName = t(translation.name)

          return (
            <span
              aria-label={agentName}
              className="support-agent-logo"
              data-tooltip={agentName}
              key={agent.id}
              role="img"
            >
              <img alt="" src={translation.icon} />
            </span>
          )
        })}
      </div>
      <span>{t('initialization.supportAgent')}</span>
    </div>
  )
}
