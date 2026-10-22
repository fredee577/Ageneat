import { ResourcePreview, ResourcePreviewScopeContext } from '../../components/resource-preview-card'
import { libraryPreview, nativePluginPreview } from '../../../application/resource-preview'
import { resourceStatusLabels, type ExistingProjectResource } from '../../../contracts/project-existing'
import { Switch } from '../../components/switch'
import { applyPresetPluginStates, userPluginDraft } from '../../../application/user-plugin-draft'
import type { UserPluginOverview } from '../../../application/user-plugin'
import { orderPinnedResources, type LibraryPinSettings } from '../../../application/library-browser'
import { ReversibleRemove } from '../../components/reversible-remove'
import type { ProjectFile } from '../../../contracts/project-write'
import { SkillModeHint } from './skill-mode-hint'
import type { SkillWriteMode } from '../../../contracts/project-write'
import { ProjectWriteControls } from './project-write-controls'
import type { InitialSessionOutcome } from '../../../contracts/initial-session'
import { InitialSessionCard } from './initial-session-card'
import { ActionDialog } from '../../components/action-dialog'
import { combineProjectResources, type PreparedProjectFolder } from '../../../application/project-folder'
import { StatusToast, useStatusToast } from '../../components/status-toast'
import { PresetControls } from './preset-controls'
import { PresetDialog } from './preset-dialog'
import { isPresetModified, mergeSavedPreset, presetReferences, type PreparedPreset } from '../../../application/preset-workflow'
import type { AppError } from '../../../contracts/app-error'
import type { ProjectGitIgnoreMode } from '../../../contracts/project-write'
import type { InitialSessionServices } from '../../../application/initial-session'
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { filterLibraryResources, type ConfigurationLibraryServices } from '../../../application/project-library'
import type { LibraryCatalog, LibraryResource } from '../../../contracts/library'
import { agentDefinitions, type AgentId } from '../../../domain/agent'
import { Button } from '../../components/button'
import { Checkbox, Input, Radio, Textarea } from '../../components/form-controls'
import { AgentPicker } from '../../components/agent-picker'
import { LoadingDots } from '../../components/loading-dots'
import { ResourceList } from '../../components/resource-list'
import { ResourcePreviewSection } from '../../components/resource-preview-section'
import { HoverInfo } from '../../components/hover-info'
import { formatFileSize } from '../../formatters/file-size'
import { estimateTokensFromBytes } from '../../../domain/token-estimate'
import { formatNumber } from '../../formatters/locale'

const agentIcons: Record<string, string> = {
  claude: new URL('../../../../asset/agentlogo/claude.svg', import.meta.url).href,
  codex: new URL('../../../../asset/agentlogo/openai.svg', import.meta.url).href,
  piAgent: new URL('../../../../asset/agentlogo/pi.svg', import.meta.url).href,
  hermesAgent: new URL('../../../../asset/agentlogo/hermes.svg', import.meta.url).href,
}
const categories = ['preset', 'instruction', 'skill', 'plugin', 'mcp', 'api'] as const
const previewKinds = ['skill', 'plugin', 'mcp'] as const
const availableProjectAgents = agentDefinitions.filter((agent) => agent.supportStatus === 'supported')

type CatalogState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; catalog: LibraryCatalog }

export function defaultResourcePickerCategory(resources: readonly Pick<LibraryResource, 'kind'>[], scope: 'project' | 'user'): typeof categories[number] | null {
  const availableCategories = categories.filter(kind => scope !== 'user' || kind !== 'plugin')
  return resources.some(resource => resource.kind === 'skill') ? 'skill' : availableCategories.find(kind => resources.some(resource => resource.kind === kind)) ?? null
}

export function NewProjectPage({ pinSettings, defaultSkillWriteMode = 'symlink', scope = 'project', initialProject, onChooseProjectFolder, services, initialSessions, onCancel, onSaved }: { pinSettings: LibraryPinSettings; defaultSkillWriteMode?: SkillWriteMode; scope?: 'project' | 'user'; initialProject?: { agentId: AgentId; path: string; presetId?: string }; onChooseProjectFolder: (defaultPath?: string) => Promise<string | null>; services: ConfigurationLibraryServices; initialSessions: InitialSessionServices; onCancel: () => void; onSaved: (project: { agentId: AgentId; path: string }) => void | Promise<void> }) {
  const { t, i18n } = useTranslation()
  const skillHintAnchor = useRef<HTMLSpanElement>(null)
  const [agentId, setAgentId] = useState<AgentId | null>(initialProject?.agentId ?? null)
  const [path, setPath] = useState(initialProject?.path ?? '')
  // 初始项目仅提供候选目录；是否为修改配置必须由 project-lock 决定。 / An initial project only provides a candidate directory; the lock decides whether this is a change.
  const [changeConfig, setChangeConfig] = useState(false)
  const [gitIgnoreMode, setGitIgnoreMode] = useState<ProjectGitIgnoreMode | null>(null)
  const [gitInfoExcludeAvailable, setGitInfoExcludeAvailable] = useState<boolean | null>(null)
  const [category, setCategory] = useState<string | null>(null)
  const [tag, setTag] = useState('')
  const [query, setQuery] = useState('')
  const [lockedIds, setLockedIds] = useState<ReadonlySet<string>>(new Set())
  const [modifiedIds, setModifiedIds] = useState<ReadonlySet<string>>(new Set())
  const [instructionSource, setInstructionSource] = useState<ProjectFile | null>(null)
  const [instructionReady, setInstructionReady] = useState(false)
  const [instructionRemoved, setInstructionRemoved] = useState(false)
  const [originalRemoved, setOriginalRemoved] = useState(false)
  const [removedIds, setRemovedIds] = useState<ReadonlySet<string>>(new Set())
  const [pins, setPins] = useState<string[]>([])
  const [pinsReady, setPinsReady] = useState(false)
  const [pinBusy, setPinBusy] = useState(false)
  const pinSaving = useRef(false)
  useEffect(() => {
    let active = true
    void pinSettings.load().then(result => {
      if (!active) return
      if (result.ok) { setPins(result.value.pinnedResourceIds); setPinsReady(true) }
      else setConfigurationError(result.error)
    }).catch(() => { if (active) setConfigurationError({ code: 'operationFailed', params: {} }) })
    return () => { active = false }
  }, [pinSettings])
  const togglePin = async (id: string) => {
    if (!pinsReady || pinSaving.current) return
    pinSaving.current = true; setPinBusy(true)
    try {
      const result = await pinSettings.set(id, !pins.includes(id))
      if (!mounted.current) return
      if (result.ok) setPins(result.value.pinnedResourceIds)
      else setConfigurationError(result.error)
    } catch { if (mounted.current) setConfigurationError({ code: 'operationFailed', params: {} }) }
    finally { pinSaving.current = false; if (mounted.current) setPinBusy(false) }
  }
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set())
  const [state, setState] = useState<CatalogState>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const [appliedPreset, setAppliedPreset] = useState<LibraryResource | null>(null)
  const [pendingPreset, setPendingPreset] = useState<PreparedPreset | null>(null)
  const [presetBusy, setPresetBusy] = useState(false)
  const [projectBusy, setProjectBusy] = useState(false)
  const [existingResources, setExistingResources] = useState<ExistingProjectResource[] | null>(null)
  const [nativeActions, setNativeActions] = useState<Record<string, 'retain' | 'remove' | 'library'>>({})
  const [existingPlugins, setExistingPlugins] = useState<import('../../../contracts/project-plugin').ProjectPlugin[] | null>(null)
  const [removedExistingPlugins, setRemovedExistingPlugins] = useState<ReadonlySet<string>>(new Set())
  const [userPlugins, setUserPlugins] = useState<UserPluginOverview | null>(null)
  const [pluginStates, setPluginStates] = useState<Record<string, boolean>>({})
  const [pluginIssues, setPluginIssues] = useState<{ identifier: string; reason: import('../../../contracts/plugin-validation').PluginValidationReason }[]>([])
  useEffect(() => {
    let active = true
    setUserPlugins(null); setPluginStates({}); setPluginIssues([])
    if (scope !== 'user' || !agentId || !services.loadUserPlugins) return
    void services.loadUserPlugins().then(result => {
      if (!active) return
      if (result.ok) setUserPlugins(result.value)
      else setConfigurationError(result.error)
    }).catch(() => { if (active) setConfigurationError({ code: 'operationFailed', params: {} }) })
    return () => { active = false }
  }, [scope, agentId, services])
  const [configurationReady, setConfigurationReady] = useState(scope !== 'user')
  const [configurationError, setConfigurationError] = useState<AppError | null>(null)
  const [savedWithIssues, setSavedWithIssues] = useState(false)
  const [isChoosingProjectFolder, setChoosingProjectFolder] = useState(false)
  const [pendingFolder, setPendingFolder] = useState<PreparedProjectFolder | null>(null)
  const [dismissedUnavailableCatalog, setDismissedUnavailableCatalog] = useState<string | null>(null)
  const folderOperation = useRef(false)
  const initialProjectPrepared = useRef(false)
  const finalizingInitialSession = useRef(false)
  const initialPresetPrepared = useRef(false)
  const interactionBusy = presetBusy || projectBusy || isChoosingProjectFolder || Boolean(pendingFolder)
  const presetOperation = useRef(false)
  const mounted = useRef(true)
  const [saveDialogOpen, setSaveDialogOpen] = useState(false)
  const [presetName, setPresetName] = useState('')
  const [presetDescription, setPresetDescription] = useState('')
  const [presetError, setPresetError] = useState<AppError | null>(null)
  const [returnToSaveDialog, setReturnToSaveDialog] = useState(false)
  const [initialSessionState, setInitialSessionState] = useState<'running' | 'applied' | InitialSessionOutcome | null>(null)
  const { notification, showToast, dismissToast } = useStatusToast()
  const [skillModes, setSkillModes] = useState<Record<string, SkillWriteMode>>({})
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => { if (state.status === 'loading') setDismissedUnavailableCatalog(null) }, [state.status])
  useEffect(() => {
    if (scope === 'user' || !path || !services.gitInfoExcludeAvailable) { setGitInfoExcludeAvailable(false); return }
    let active = true
    setGitInfoExcludeAvailable(null)
    void services.gitInfoExcludeAvailable(path).then((result) => {
      if (!active) return
      const available = result.ok && result.value
      setGitInfoExcludeAvailable(available)
      setGitIgnoreMode((current) => current === 'gitInfoExclude' && !available ? 'gitignore' : current)
    }).catch(() => { if (active) setGitInfoExcludeAvailable(false) })
    return () => { active = false }
  }, [path, scope, services])

  useEffect(() => {
    if (!agentId) return
    let active = true
    setState({ status: 'loading' })
    void services.loadResources(agentId).then((result) => {
      if (!active) return
      if (!result.ok) { setState({ status: 'error' }); if (scope === 'user') setConfigurationError(result.error); return }
      setState({ status: 'ready', catalog: result.value })
      setCategory(defaultResourcePickerCategory(services.pickerResources?.(agentId, result.value.resources) ?? result.value.resources, scope))
      setTag('')
      setQuery('')
    }).catch(() => { if (active) { setState({ status: 'error' }); if (scope === 'user') setConfigurationError({ code: 'operationFailed', params: { reason: 'readFailed' } }) } })
    return () => { active = false }
  }, [agentId, reload, scope, services])

  useEffect(() => {
    let active = true
    setInstructionReady(false); setInstructionSource(null); setInstructionRemoved(false); setOriginalRemoved(false); setRemovedIds(new Set())
    if (!agentId || !path || !services.loadInstructionDraft) return
    void services.loadInstructionDraft(path, agentId).then(result => {
      if (!active) return
      if (!result.ok) { setConfigurationError(result.error); return }
      setInstructionSource(result.value); setInstructionReady(true)
    }).catch(() => { if (active) setConfigurationError({ code: 'operationFailed', params: { reason: 'readFailed' } }) })
    return () => { active = false }
  }, [path, agentId, services])

  useEffect(() => {
    let active = true
    setExistingPlugins(null); setRemovedExistingPlugins(new Set())
    if (scope !== 'project' || !agentId || !path) return
    if (!services.loadExistingProjectPlugins) { setExistingPlugins([]); return }
    void services.loadExistingProjectPlugins(path, agentId).then(result => {
      if (!active) return
      if (result.ok) setExistingPlugins(result.value)
      else setConfigurationError(result.error)
    }).catch(() => { if (active) setConfigurationError({ code: 'operationFailed', params: {} }) })
    return () => { active = false }
  }, [scope, path, agentId, services])
  useEffect(() => {
    let active = true
    setExistingResources(null); setNativeActions({})
    if (scope !== 'project' || !agentId || !path) return
    if (!services.loadExistingProjectResources) { setExistingResources([]); return }
    void services.loadExistingProjectResources(path, agentId).then(result => {
      if (!active) return
      if (result.ok) setExistingResources(result.value)
      else setConfigurationError(result.error)
    }).catch(() => { if (active) setConfigurationError({ code: 'operationFailed', params: { reason: 'readFailed' } }) })
    return () => { active = false }
  }, [scope, path, agentId, services])
  const nativeDrafts = (existingResources ?? []).filter(resource => !resource.managed).map(resource => ({ ...resource, action: nativeActions[resource.resourceId] ?? 'retain' as const }))
  const nativeIds = new Set(nativeDrafts.map(resource => resource.resourceId))
  const adoptedNative = nativeDrafts.filter(resource => resource.action === 'library' || resource.action === 'retain' && resource.status !== 'modified')
  const nativeInput = nativeDrafts.map(({ status: _status, symlink: _symlink, managed: _managed, skillMetrics: _skillMetrics, linkedToLibrary: _linkedToLibrary, ...draft }) => draft)
  const toggleNativeRemoval = (id: string) => setNativeActions(current => ({ ...current, [id]: current[id] === 'remove' ? 'retain' : 'remove' }))
  const toggleExistingPlugin = (identifier: string) => setRemovedExistingPlugins(current => {
    const next = new Set(current)
    if (next.has(identifier)) next.delete(identifier); else next.add(identifier)
    return next
  })
  const existingPluginIdentifiers = new Set(existingPlugins?.map(plugin => plugin.identifier))
  const removedNative = existingPlugins?.filter(plugin => removedExistingPlugins.has(plugin.identifier)) ?? []
  const resources = state.status === 'ready' ? state.catalog.resources.map(resource => ({ ...resource, modified: modifiedIds.has(resource.id), skillMode: skillModes[resource.id] ?? defaultSkillWriteMode })) : []
  // 仅已入库 Plugin 可纳管；未收录条目保留原生配置。 / Only Library plugins may join Lock.
  const retainedPluginResources = resources.filter(resource => resource.kind === 'plugin' && existingPluginIdentifiers.has(resource.pluginIdentifier ?? '') && !removedExistingPlugins.has(resource.pluginIdentifier!))
  const pluginRemoval = existingPlugins?.length && (removedNative.length || retainedPluginResources.length) ? { path: existingPlugins[0].filePath, expectedHash: existingPlugins[0].hash, identifiers: removedNative.map(plugin => plugin.identifier), retainedIdentifiers: retainedPluginResources.map(resource => resource.pluginIdentifier!) } : undefined
  const selected = [...selectedIds].flatMap((id) => resources.find((resource) => resource.id === id) ?? [])
  const instructions = selected.filter((resource) => resource.kind === 'instruction')
  const skills = selected.filter((resource) => resource.kind === 'skill')
  const instructionPath = instructionSource?.path ?? (agentId ? services.instructionTarget(agentId) : undefined)
  const instructionFile = instructionPath?.split('/').at(-1)
  const toggleRemoved = (id: string) => setRemovedIds(current => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const activeSelected = [...new Map([...selected, ...retainedPluginResources].map(resource => [resource.id, resource])).values()].filter(resource => !nativeIds.has(resource.id) && !(scope === 'project' && resource.kind === 'plugin' && existingPlugins?.some(plugin => plugin.identifier === resource.pluginIdentifier && removedExistingPlugins.has(plugin.identifier))) && !removedIds.has(resource.id) && !(instructionRemoved && resource.kind === 'instruction'))
  const pickerResources = (agentId ? services.pickerResources?.(agentId, resources) ?? resources : resources).filter(resource => scope !== 'user' || resource.kind !== 'plugin')
  const tags = useMemo(() => [...new Set(pickerResources.filter((resource) => resource.kind === category).flatMap((resource) => resource.tags))].sort(), [pickerResources, category])
  const visible = orderPinnedResources(filterLibraryResources(pickerResources, category ?? '', query, tag), pins)
  const unavailableCatalogKey = state.status === 'ready' && state.catalog.unavailableCount > 0 ? `${agentId}:${state.catalog.unavailableCount}` : ''
  const unavailableResourcesVisible = Boolean(unavailableCatalogKey && unavailableCatalogKey !== dismissedUnavailableCatalog)
  const presetSelected = scope === 'user' ? [...activeSelected, ...resources.filter(resource => resource.kind === 'plugin' && userPlugins?.plugins.some(plugin => plugin.identifier === resource.pluginIdentifier && plugin.validation.passed && (pluginStates[plugin.identifier] ?? plugin.enabled)))] : activeSelected
  const modified = isPresetModified(appliedPreset, agentId, presetSelected)
  const references = presetReferences(activeSelected)
  const canSavePreset = Boolean(agentId && presetReferences(presetSelected).ok && selected.length === selectedIds.size && state.status === 'ready')
  const canUpdatePreset = canSavePreset && modified && Boolean(appliedPreset)
  const presetErrorMessage = presetError ? t(`preset.errors.${presetError.params.reason ?? 'saveFailed'}`, { defaultValue: t('preset.errors.saveFailed'), resourceId: presetError.params.resourceId ?? '' }) : ''
  const showPresetError = (error: AppError, restoreSaveDialog = false) => {
    setPresetError(error)
    setReturnToSaveDialog(restoreSaveDialog)
    if (restoreSaveDialog) setSaveDialogOpen(false)
  }
  const closePresetError = () => {
    setPresetError(null)
    if (returnToSaveDialog) setSaveDialogOpen(true)
    setReturnToSaveDialog(false)
  }
  const commitPreset = (prepared: PreparedPreset) => {
    setNativeActions(current => ({ ...current, ...Object.fromEntries(prepared.selection.filter(resource => nativeIds.has(resource.id)).map(resource => [resource.id, 'library' as const])) }))
    setRemovedExistingPlugins(current => new Set([...current].filter(identifier => !prepared.selection.some(resource => resource.kind === 'plugin' && resource.pluginIdentifier === identifier))))
    setAgentId(prepared.resource.preset!.agentId)
    setState({ status: 'ready', catalog: prepared.catalog })
    setSelectedIds(new Set(prepared.selection.filter(resource => scope !== 'user' || resource.kind !== 'plugin').map((resource) => resource.id)))
    if (scope === 'user' && userPlugins) {
      const applied = applyPresetPluginStates(userPlugins, pluginStates, prepared.pluginIdentifiers ?? [])
      setPluginStates(applied.enabled); setPluginIssues(applied.issues)
    }
    setAppliedPreset(prepared.resource)
    setPendingPreset(null)
    setPresetError(null)
    showToast(t('preset.applied'), 'success')
  }
  const applyPreset = async (id: string) => {
    if (presetOperation.current || scope === 'user' && !userPlugins) return
    presetOperation.current = true
    setPresetBusy(true); setPresetError(null); setReturnToSaveDialog(false); dismissToast()
    try {
      const result = await services.preparePreset(id)
      if (!mounted.current) return
      if (!result.ok) { showPresetError(result.error); return }
      if (appliedPreset?.id === id && !isPresetModified(result.value.resource, agentId, presetSelected)) { commitPreset(result.value); return }
      if (selectedIds.size > 0) setPendingPreset(result.value)
      else commitPreset(result.value)
    } catch { if (mounted.current) showPresetError({ code: 'operationFailed', params: { reason: 'readFailed' } }) }
    finally { presetOperation.current = false; if (mounted.current) setPresetBusy(false) }
  }
  const saveCurrentPreset = async (update: boolean) => {
    if (!agentId || !canSavePreset || presetOperation.current || (update && !canUpdatePreset)) return
    presetOperation.current = true
    setPresetBusy(true); setPresetError(null); setReturnToSaveDialog(false); dismissToast()
    try {
      const result = await services.savePreset({ agentId, selectedIds: presetSelected.map(resource => resource.id), name: presetName, description: presetDescription, ...(update && appliedPreset ? { current: appliedPreset } : {}) })
      if (!mounted.current) return
      if (!result.ok) { showPresetError(result.error, !update); return }
      setState((current) => current.status === 'ready' ? { ...current, catalog: mergeSavedPreset(current.catalog, result.value) } : current)
      setAppliedPreset(result.value); setSaveDialogOpen(false)
      showToast(t(update ? 'preset.updated' : 'preset.saved'), 'success')
    } catch { if (mounted.current) showPresetError({ code: 'operationFailed', params: { reason: 'saveFailed' } }, !update) }
    finally { presetOperation.current = false; if (mounted.current) setPresetBusy(false) }
  }
  const cancelPreset = () => { setPendingPreset(null) }
  const chooseAgent = (id: AgentId) => {
    if (id === agentId || interactionBusy) return
    setAppliedPreset(null); setPresetError(null); setReturnToSaveDialog(false); dismissToast()
    setAgentId(id)
    setModifiedIds(new Set()); setLockedIds(new Set()); setRemovedIds(new Set()); setSkillModes({})
    setChangeConfig(false)
    setGitIgnoreMode(null)
    setSelectedIds(new Set())
    setState({ status: 'loading' })
    setCategory(null)
    setTag('')
    setQuery('')
  }
  const chooseProjectFolder = async () => {
    if (folderOperation.current || interactionBusy || !agentId || state.status !== 'ready') return
    folderOperation.current = true
    setChoosingProjectFolder(true)
    try {
      const selectedPath = await onChooseProjectFolder(path || undefined)
      if (!selectedPath || !mounted.current) return
      const result = await services.prepareFolder(selectedPath, agentId, state.catalog)
      if (!mounted.current) return
      if (!result.ok) {
        if (result.error.params.reason === 'homeFolder') setConfigurationError(result.error)
        else showToast(t('newProject.folderReadFailed'), 'warning')
        return
      }
      if (!result.value) {
        setChangeConfig(false)
        setModifiedIds(new Set()); setLockedIds(new Set()); setRemovedIds(new Set()); setSkillModes({})
        setPath(selectedPath)
      }
      else if (selectedIds.size) setPendingFolder(result.value)
      else commitFolder(result.value, 'replace')
    } catch {
      if (mounted.current) showToast(t('newProject.folderReadFailed'), 'warning')
    } finally {
      folderOperation.current = false
      if (mounted.current) setChoosingProjectFolder(false)
    }
  }
  const commitFolder = (folder: PreparedProjectFolder, mode: 'merge' | 'replace') => {
    setSkillModes(Object.fromEntries(folder.selection.filter(resource => resource.kind === 'skill').map(resource => [resource.id, resource.skillMode ?? 'copy'])))
    setPath(folder.path)
    setLockedIds(new Set(folder.selection.map(resource => resource.id)))
    setRemovedIds(new Set())
    setChangeConfig(true)
    setModifiedIds(new Set(folder.selection.filter(resource => resource.modified).map(resource => resource.id)))
    setSelectedIds(new Set(combineProjectResources(selected, folder.selection.filter(resource => resource.kind !== 'instruction'), mode).map((resource) => resource.id)))
    if (mode === 'replace') setAppliedPreset(null)
    if (mode === 'replace') setGitIgnoreMode(folder.gitIgnoreMode)
    setPendingFolder(null)
    if (folder.skippedCount) showToast(t('newProject.folderSkipped', { count: folder.skippedCount }), 'warning')
  }
  useEffect(() => {
    if (!initialProject || initialProjectPrepared.current || agentId !== initialProject.agentId || state.status !== 'ready') return
    initialProjectPrepared.current = true
    void services.prepareFolder(initialProject.path, initialProject.agentId, state.catalog).then((result) => {
      if (!mounted.current) return
      if (!result.ok) { if (scope === 'user' || result.error.params.reason === 'homeFolder') setConfigurationError(result.error); else showToast(t('newProject.folderReadFailed'), 'warning'); return }
      if (result.value) commitFolder(result.value, 'replace')
      else setChangeConfig(false)
      setConfigurationReady(true)
    }).catch(() => { if (mounted.current) { if (scope === 'user') setConfigurationError({ code: 'operationFailed', params: { reason: 'readFailed' } }); else showToast(t('newProject.folderReadFailed'), 'warning') } })
  }, [agentId, initialProject, scope, services, showToast, state])
  useEffect(() => {
    if (scope === 'user' && !userPlugins || !initialProject?.presetId || initialPresetPrepared.current || agentId !== initialProject.agentId || state.status !== 'ready') return
    initialPresetPrepared.current = true
    void services.preparePreset(initialProject.presetId).then((result) => {
      if (!mounted.current) return
      if (result.ok) commitPreset(result.value)
      else showPresetError(result.error)
    }).catch(() => { if (mounted.current) showPresetError({ code: 'operationFailed', params: { reason: 'readFailed' } }) })
  }, [agentId, initialProject, services, state, scope, userPlugins])
  const toggleResource = (id: string) => {
    if (interactionBusy) return
    const native = nativeDrafts.find(resource => resource.resourceId === id)
    if (native) { if (native.status === 'modified' && native.action !== 'library') setNativeActions(current => ({ ...current, [id]: 'library' })); else toggleNativeRemoval(id); return }
    const resource = resources.find(resource => resource.id === id)
    if (scope === 'project' && resource?.kind === 'plugin' && existingPluginIdentifiers.has(resource.pluginIdentifier ?? '')) { toggleExistingPlugin(resource.pluginIdentifier!); return }
    if (interactionBusy) return
    dismissToast()
    if (modifiedIds.has(id) || lockedIds.has(id)) { if (!selectedIds.has(id)) setSelectedIds(current => new Set([...current, id])); else toggleRemoved(id); return }
    if (removedIds.has(id)) { toggleRemoved(id); return }
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const changeCategory = (id: string | null) => { setCategory(id); setTag(''); setQuery('') }
  const toggleGitIgnore = (enabled: boolean) => {
    if (enabled && gitInfoExcludeAvailable === null) return
    setGitIgnoreMode(enabled ? (gitInfoExcludeAvailable ? 'gitInfoExclude' : 'gitignore') : null)
  }
  const emptyMessage = category === 'api'
    ? t(`newProject.empty.${category}`)
    : t(query || tag ? 'newProject.noMatches' : 'newProject.emptyResources')
  const finishInitialSession = () => {
    if (!agentId || !path || initialSessionState === 'running' || finalizingInitialSession.current) return
    finalizingInitialSession.current = true
    void Promise.resolve(onSaved({ agentId, path })).catch(() => { finalizingInitialSession.current = false })
  }
  const handleProjectSaved = async ({ skippedSkills, startInitialSession }: { skippedSkills: string[]; startInitialSession: boolean }) => {
    if (!agentId || !path) return
    if (scope === 'user' && skippedSkills.length) {
      setSavedWithIssues(true)
      setConfigurationError({ code: 'operationFailed', params: { reason: 'writeFailed', path: skippedSkills.join(', ') } })
      return
    }
    if (scope === 'user' || initialProject || !startInitialSession) {
      if (skippedSkills.length) {
        showToast(t('projectWrite.partialSaved', { count: skippedSkills.length }), 'warning')
        onSaved({ agentId, path })
      } else {
        // 成功后统一等待关闭弹窗再返回。Wait for the success dialog to close before returning.
        setInitialSessionState('applied')
      }
      return
    }
    setInitialSessionState('running')
    const outcome = await initialSessions.start({ agentId, path })
    if (mounted.current) setInitialSessionState(outcome)
  }

  return <ResourcePreviewScopeContext.Provider value={{ agentId: agentId ?? 'codex', scope, projectPath: path, revision: String(reload) }}>{initialSessionState && <InitialSessionCard state={initialSessionState} onClose={finishInitialSession} />}<StatusToast notification={notification} onDismiss={dismissToast} /><div className={`new-project-layout${scope === 'user' ? ' new-project-layout--user' : ''}`}>
    {!agentId && <div aria-hidden="true" className="project-agent-step__backdrop" />}
    {!agentId ? <section className="project-agent-step is-highlighted highlight-pulse highlight-pulse--double" aria-labelledby="choose-project-agent">
      <div className="project-agent-step__content"><p>{t('newProject.stepOne')}</p><h2 id="choose-project-agent">{t('newProject.chooseAgent')}</h2>
        <div className="project-agent-options">{availableProjectAgents.map((agent) => <button type="button" className="project-agent-option" key={agent.id}
          onClick={() => chooseAgent(agent.id)}>
          <span className="project-agent-option__icon"><img alt="" src={agentIcons[agent.id]} /></span>
          <span>{t(`initialization.agents.${agent.id}`)}</span>
        </button>)}</div>
      </div>
    </section> : <ResourceList pinnedIds={new Set(pins)} onTogglePin={id => void togglePin(id)} pinDisabled={!pinsReady || pinBusy || interactionBusy} title={t('newProject.chooseResource')} subtitle={t('newProject.library')}
      categories={categories.filter(id => scope !== 'user' || !['api', 'plugin'].includes(id)).map((id) => ({ id, label: t(`newProject.categories.${id}`) }))}
      activeCategory={category} onCategoryChange={changeCategory} query={query} onQueryChange={setQuery}
      tags={tags} activeTag={tag} onTagChange={setTag} selectedIds={category === 'preset' ? new Set(appliedPreset && !modified ? [appliedPreset.id] : []) : new Set([...selectedIds].filter(id => !nativeIds.has(id) && !removedIds.has(id) && !existingPluginIdentifiers.has(resources.find(resource => resource.id === id)?.pluginIdentifier ?? '')).concat(adoptedNative.map(resource => resource.resourceId)).concat(resources.filter(resource => resource.kind === 'plugin' && existingPluginIdentifiers.has(resource.pluginIdentifier ?? '') && !removedExistingPlugins.has(resource.pluginIdentifier!)).map(resource => resource.id)))}
      onToggleItem={category === 'preset' ? (id) => void applyPreset(id) : toggleResource}
      items={visible.map((resource) => ({ id: resource.id, label: resource.name, preview: libraryPreview(resource), description: resource.description, disabled: interactionBusy || resource.disabled, icon: resource.preset ? agentIcons[resource.preset.agentId] : undefined }))}
      loading={state.status === 'loading'} emptyMessage={emptyMessage}
      status={state.status === 'loading' ? <p className="resource-list__message" role="status">{t('newProject.loading')}<LoadingDots /></p>
        : state.status === 'error' && scope === 'project' ? <div className="resource-list__message resource-list__message--error" role="alert"><p>{t('newProject.loadFailed')}</p><Button onClick={() => setReload((value) => value + 1)}>{t('newProject.retry')}</Button></div> : undefined}
    />}
    <section className="project-preview" aria-labelledby="new-project-title">
      <header className="project-preview__header"><h1 id="new-project-title">{t(scope === 'user' ? 'agentsPage.configurationTitle' : changeConfig ? 'newProject.changeConfig' : 'newProject.title')}</h1>
        <PresetControls current={appliedPreset} agentIcons={agentIcons} modified={modified} busy={interactionBusy || state.status !== 'ready'}
          canUpdate={canUpdatePreset} canSave={canSavePreset}
          onUpdate={() => void saveCurrentPreset(true)}
          onSave={() => { setPresetName(''); setPresetDescription(''); setPresetError(null); setReturnToSaveDialog(false); setSaveDialogOpen(true) }} />
      </header>
      <div className="project-preview__fields">{scope === 'user' ? <div className="project-field"><span>{t('newProject.agent')}</span><span>{t(`initialization.agents.${agentId}`)}</span></div> : <>
        <div className="project-field"><span>{t('newProject.path')}</span><button aria-label={t('newProject.path')} className={`project-path-picker${path ? '' : ' is-placeholder'}`} disabled={isChoosingProjectFolder || interactionBusy} onClick={() => void chooseProjectFolder()} type="button">{path || t('newProject.pathPlaceholder')}</button></div>
        <div className="project-field"><span>{t('newProject.agent')}</span><AgentPicker disabled={interactionBusy} label={t('newProject.agent')} onChange={(id) => chooseAgent(id as AgentId)} options={availableProjectAgents.map((agent) => ({ id: agent.id, icon: agentIcons[agent.id], label: t(`initialization.agents.${agent.id}`) }))} value={agentId ?? ''} /></div>
      </>}</div>
      <div className="project-preview__groups" aria-label={t('newProject.preview')}>
        <div className="project-preview__groups-content">
          <ResourcePreviewSection title={t('newProject.model').toUpperCase()} />
          <ResourcePreviewSection title={t('newProject.categories.instruction').toUpperCase()}>
          {(instructions.length > 0 || instructionSource?.hash !== null && instructionSource !== null) && instructionFile && <div className="project-instruction-tree">
            <div className="project-preview-resource project-instruction-tree__main">
              <ReversibleRemove removed={instructionRemoved} disabled={interactionBusy} name={instructionFile} onToggle={() => setInstructionRemoved(!instructionRemoved)}><ResourcePreview item={{ name: instructionFile, kind: 'instruction', path: instructionPath, body: instructionSource?.bytes ? new TextDecoder().decode(new Uint8Array(instructionSource.bytes)).slice(0, 8000) : undefined }} /></ReversibleRemove>
            </div>
            <ul className="project-instruction-tree__modules">
              {instructionSource?.hash !== null && instructionSource !== null && <li><ReversibleRemove removed={originalRemoved} disabled={interactionBusy || instructionRemoved} name={t('newProject.originalPrompt')} onToggle={() => setOriginalRemoved(!originalRemoved)}><ResourcePreview item={{ name: t('newProject.originalPrompt'), kind: 'instruction', path: instructionPath, body: instructionSource?.bytes ? new TextDecoder().decode(new Uint8Array(instructionSource.bytes)).slice(0, 8000) : undefined }} /> <span className="instruction-origin">({t('newProject.existing')})</span></ReversibleRemove></li>}
              {instructions.map(resource => <li key={resource.id}><ReversibleRemove removed={false} disabled={interactionBusy || instructionRemoved} name={resource.name} onToggle={() => setSelectedIds(current => { const next = new Set(current); next.delete(resource.id); return next })}><ResourcePreview item={libraryPreview(resource)} /> <span className="instruction-origin">({t('newProject.new')})</span></ReversibleRemove></li>)}
            </ul>
          </div>}
          </ResourcePreviewSection>
          {previewKinds.map((kind) => <ResourcePreviewSection title={t(`newProject.categories.${kind}`).toUpperCase()} key={kind}>
          {kind === 'skill' && (skills.length > 0 || nativeDrafts.some(resource => resource.kind === 'skill')) && <div className="project-preview-resource__metrics-header project-preview-resource__metrics-header--skill">
            <span /><span className="project-preview-resource__symlink"><SkillModeHint><span ref={skillHintAnchor}>{t('newProject.symlink')}</span></SkillModeHint></span><span className="project-preview-resource__size-header"><HoverInfo content={t('newProject.skillMetrics.sizeHint')}><span>{t('newProject.skillMetrics.size')}</span></HoverInfo></span><HoverInfo direction="left" content={t('newProject.skillMetrics.preloadHint')}><span>{t('newProject.skillMetrics.preload')}</span></HoverInfo>
          </div>}
          {kind === 'plugin' && scope === 'user' ? <>
            {pluginIssues.map(issue => <p className="user-plugin-reason" role="status" key={issue.identifier}>{issue.identifier}: {t(`userPlugins.reasons.${issue.reason}`)}</p>)}
            {userPlugins?.incomplete && <p className="user-plugin-reason">{t('userPlugins.incomplete')}</p>}
            {userPlugins?.plugins.map(plugin => <div className="project-preview-resource projects-overview-plugin" key={plugin.identifier}>
              <span className="project-preview-resource__name"><ResourcePreview item={nativePluginPreview(plugin, resources)} />{!plugin.validation.passed && <span className="user-plugin-reason">{t(`userPlugins.reasons.${plugin.validation.configuration.reason ?? plugin.validation.installationCheck.reason ?? 'installationUnconfirmed'}`)}</span>}</span>
              {plugin.enabled === null ? <span className="user-plugin-reason">{t('userPlugins.unknown')}</span> : <Switch label={t('userPlugins.enable', { name: plugin.name })} checked={pluginStates[plugin.identifier] ?? plugin.enabled} disabled={interactionBusy || !plugin.validation.passed} onCheckedChange={enabled => setPluginStates(current => ({ ...current, [plugin.identifier]: enabled }))} />}
            </div>)}
          </> : <>
          {kind === 'plugin' && scope === 'project' && existingPlugins?.map(plugin => <div className="project-preview-resource" key={`existing:${plugin.identifier}`}><ReversibleRemove name={plugin.name} removed={removedExistingPlugins.has(plugin.identifier)} disabled={interactionBusy} onToggle={() => toggleExistingPlugin(plugin.identifier)}><span><ResourcePreview item={nativePluginPreview(plugin, resources)} /> {!plugin.managed && <ResourceStatus status="existing" kind="plugin" />}</span></ReversibleRemove></div>)}
          {scope === 'project' && nativeDrafts.filter(resource => resource.kind === kind).map(resource => <div className={`project-preview-resource${resource.action === 'remove' ? ' is-removed' : ''}`} key={`native:${resource.resourceId}`}>
            <ReversibleRemove name={resource.name} removed={resource.action === 'remove'} disabled={interactionBusy} onToggle={() => toggleNativeRemoval(resource.resourceId)}><ResourcePreview item={{ name: resource.name, kind: resource.kind, path: resource.path, metrics: resource.skillMetrics, revision: resource.expectedHash, source: { path: resource.path, resourceId: resource.resourceId, native: true } }} /> <ResourceStatus status={resourceStatusLabels[resource.status]} kind={resource.kind} /></ReversibleRemove>
            {resource.action !== 'remove' && resource.status !== 'modified' && resource.symlink && !resource.linkedToLibrary && <span className="project-plugin-target">{t('newProject.linkToLibraryOnApply')}</span>}
            {resource.kind === 'skill' && <><span className="project-preview-resource__symlink"><SkillModeHint anchorRef={skillHintAnchor}><Checkbox className="form-checkbox--symlink" aria-label={`${t('newProject.symlink')}: ${resource.name}`} checked={resource.symlink || (skillModes[resource.resourceId] ?? 'copy') === 'symlink'} disabled={interactionBusy || resource.action === 'remove' || resource.symlink || resource.status === 'modified' && resource.action !== 'library'} onChange={event => { const mode: SkillWriteMode = event.currentTarget.checked ? 'symlink' : 'copy'; setSkillModes(current => ({ ...current, [resource.resourceId]: mode })) }} /></SkillModeHint></span><span className="project-preview-resource__size">{resource.skillMetrics && !resource.symlink && (skillModes[resource.resourceId] ?? 'copy') !== 'symlink' ? formatFileSize(resource.skillMetrics.skillTotalBytes) : '-'}</span><span className="project-preview-resource__preload">{resource.skillMetrics ? `≈ ${formatNumber(estimateTokensFromBytes(resource.skillMetrics.preloadBytes), i18n.language)} ${t('newProject.tokens')}` : '-'}</span></>}
          </div>)}
          {selected.filter((resource) => resource.kind === kind && !nativeIds.has(resource.id) && !(kind === 'plugin' && scope === 'project' && existingPluginIdentifiers.has(resource.pluginIdentifier ?? ''))).map((resource) => <PreviewResource status={scope === 'project' && !lockedIds.has(resource.id) ? resource.kind === 'plugin' ? 'new' : resourceStatusLabels[existingResources?.find(row => row.resourceId === resource.id)?.status ?? 'new'] : undefined} operationHint={kind === 'plugin' && scope === 'project' && !lockedIds.has(resource.id) && agentId && services.pluginConfigurationPath?.(agentId) ? t('newProject.addToProject', { path: services.pluginConfigurationPath(agentId) }) : undefined} removed={removedIds.has(resource.id)} reversible={Boolean(resource.modified) || lockedIds.has(resource.id)} skillHintAnchor={skillHintAnchor} onSkillModeChange={mode => setSkillModes(current => ({ ...current, [resource.id]: mode }))} disabled={interactionBusy || Boolean(resource.disabled)} resource={resource} key={resource.id} showPath={false} onRemove={() => toggleResource(resource.id)} />)}</>}
          </ResourcePreviewSection>)}
        </div>
      </div>
      <footer className="project-preview__footer">
        <div className="project-preview__footer-row">
          {scope === 'project' && <div className={`project-git-ignore${gitIgnoreMode ? ' is-enabled' : ''}`}>
            <label><Checkbox className="project-git-ignore__checkbox" checked={gitIgnoreMode !== null} disabled={interactionBusy || Boolean(initialSessionState) || gitInfoExcludeAvailable === null} onChange={(event) => toggleGitIgnore(event.currentTarget.checked)} />{t('newProject.gitIgnore.label')}</label>
            {gitIgnoreMode && <div className="project-git-ignore__options" role="radiogroup" aria-label={t('newProject.gitIgnore.label')}>
              <label><Radio checked={gitIgnoreMode === 'gitignore'} disabled={interactionBusy || Boolean(initialSessionState)} name="project-git-ignore" onChange={() => setGitIgnoreMode('gitignore')} />{t('newProject.gitIgnore.gitignore')}</label>
              {gitInfoExcludeAvailable
                ? <label><Radio checked={gitIgnoreMode === 'gitInfoExclude'} disabled={interactionBusy || Boolean(initialSessionState)} name="project-git-ignore" onChange={() => setGitIgnoreMode('gitInfoExclude')} />{t('newProject.gitIgnore.gitInfoExclude')}</label>
                : <HoverInfo content={t('newProject.gitIgnore.excludeUnavailable')}><label className="project-git-ignore__disabled"><Radio disabled name="project-git-ignore" />{t('newProject.gitIgnore.gitInfoExclude')}</label></HoverInfo>}
            </div>}
          </div>}
          <div className="project-preview__actions"><Button className={!agentId ? 'project-preview__cancel--step' : undefined} variant="secondary" disabled={interactionBusy || Boolean(initialSessionState)} onClick={onCancel}>{t('newProject.cancel')}</Button><ProjectWriteControls existingResources={scope === 'project' ? nativeInput : undefined} pluginRemoval={scope === 'project' ? pluginRemoval : undefined} initialSessions={scope === 'project' && !initialProject ? initialSessions : undefined} pluginState={scope === 'user' ? userPluginDraft(userPlugins, pluginStates) : undefined} removedResources={[...removedIds].filter(id => modifiedIds.has(id))} instruction={instructionSource && (instructionSource.hash !== null || instructions.length > 0) ? { path: instructionSource.path, expectedHash: instructionSource.hash, keepExisting: instructionSource.hash !== null && !originalRemoved, removed: instructionRemoved } : undefined} skillModes={Object.fromEntries([...activeSelected.filter(resource => resource.kind === 'skill').map(resource => [resource.id, resource.skillMode]), ...adoptedNative.filter(resource => resource.kind === 'skill').map(resource => [resource.resourceId, resource.symlink ? 'symlink' : skillModes[resource.resourceId] ?? 'copy'])])} scope={scope} readyToPrepare={configurationReady && instructionReady && (scope !== 'user' || userPlugins !== null) && (scope !== 'project' || existingPlugins !== null && existingResources !== null)} path={path} agentId={agentId} resources={[...(references.ok ? references.value : []), ...adoptedNative.map(resource => ({ resourceId: resource.resourceId }))]} gitIgnoreMode={gitIgnoreMode} disabled={presetBusy || isChoosingProjectFolder || Boolean(pendingFolder) || Boolean(initialSessionState)} services={services} onBusyChange={setProjectBusy} onSaved={(result) => { void handleProjectSaved(result) }} onNoChanges={onCancel} changeConfig={scope === 'user' || changeConfig} /></div>
        </div>
      </footer>
    </section>
  </div>
    {configurationError && <ActionDialog title={t(configurationError.params.reason === 'homeFolder' ? 'projectWrite.folderErrorTitle' : scope === 'user' ? 'agentWrite.errorTitle' : 'projectWrite.errorTitle')} onClose={() => { setConfigurationError(null); if (savedWithIssues && agentId) void onSaved({ agentId, path }) }}
      footer={<Button onClick={() => { setConfigurationError(null); if (savedWithIssues && agentId) void onSaved({ agentId, path }) }}>{t(configurationError.params.reason === 'homeFolder' ? 'projectWrite.folderErrorConfirm' : 'operationError.close')}</Button>}>
      <p>{t(`projectWrite.errors.${configurationError.params.reason ?? 'writeFailed'}`, { defaultValue: t('projectWrite.errors.writeFailed'), path: configurationError.params.path ?? '' })}</p>
      {configurationError.params.reason !== 'homeFolder' && configurationError.params.path && <code>{configurationError.params.path}</code>}
    </ActionDialog>}
    {pendingFolder && <ActionDialog title={t('newProject.folderConfigTitle')} onClose={() => setPendingFolder(null)}
      footer={<><Button variant="secondary" onClick={() => setPendingFolder(null)}>{t('preset.cancel')}</Button><Button variant="secondary" onClick={() => commitFolder(pendingFolder, 'merge')}>{t('newProject.merge')}</Button><Button onClick={() => commitFolder(pendingFolder, 'replace')}>{t('newProject.replace')}</Button></>}>
      <p>{t('newProject.folderConfigQuestion')}</p>
    </ActionDialog>}
    {pendingPreset && <PresetDialog title={t('preset.apply')} onClose={cancelPreset}
      footer={<><Button variant="secondary" onClick={cancelPreset}>{t('preset.cancel')}</Button><Button onClick={() => commitPreset(pendingPreset)}>{t('preset.apply')}</Button></>}>
      <p>{t('preset.confirmApply', { name: pendingPreset.resource.name })}</p>
    </PresetDialog>}
    {saveDialogOpen && <PresetDialog title={t('preset.saveNew')} busy={presetBusy} onClose={() => setSaveDialogOpen(false)}
      footer={<><Button variant="secondary" disabled={interactionBusy} onClick={() => setSaveDialogOpen(false)}>{t('preset.cancel')}</Button><Button type="submit" form="save-preset-form" disabled={presetBusy || !presetName.trim()}>{t(presetBusy ? 'preset.saving' : 'preset.save')}</Button></>}>
      <form id="save-preset-form" onSubmit={(event) => { event.preventDefault(); void saveCurrentPreset(false) }}>
        <label>{t('preset.name')}<Input required maxLength={100} disabled={interactionBusy} value={presetName} onChange={(event) => setPresetName(event.target.value)} /></label>
        <label>{t('preset.description')}<Textarea maxLength={2000} disabled={interactionBusy} value={presetDescription} onChange={(event) => setPresetDescription(event.target.value)} /></label>
      </form>
    </PresetDialog>}
    {presetError && <ActionDialog title={t('preset.errorTitle')} onClose={closePresetError}
      footer={<Button onClick={closePresetError}>{t('operationError.close')}</Button>}><p>{presetErrorMessage}</p></ActionDialog>}
    {unavailableResourcesVisible && <ActionDialog title={t('newProject.unavailableResourcesTitle')} onClose={() => setDismissedUnavailableCatalog(unavailableCatalogKey)}
      footer={<Button onClick={() => setDismissedUnavailableCatalog(unavailableCatalogKey)}>{t('operationError.close')}</Button>}><p>{t('newProject.unavailableResources', { count: state.status === 'ready' ? state.catalog.unavailableCount : 0 })}</p></ActionDialog>}
  </ResourcePreviewScopeContext.Provider>
}

function ResourceStatus({ status, kind }: { status: string; kind: LibraryResource['kind'] }) {
  const { t } = useTranslation()
  const normalized = status === 'Existing' ? 'existing' : status === 'New' ? 'new' : status === 'Modified' ? 'modified' : status === 'Not in Library' ? 'notInLibrary' : status
  const label = <span className="instruction-origin"> ({t(`newProject.${normalized}`, { defaultValue: status })})</span>
  const hint = normalized === 'existing' ? kind === 'plugin' ? t('newProject.statusHints.existingPlugin') : t('newProject.statusHints.existing')
    : normalized === 'modified' ? t('newProject.statusHints.modified')
      : normalized === 'notInLibrary' ? t('newProject.statusHints.notInLibrary') : undefined
  return hint ? <HoverInfo content={hint}>{label}</HoverInfo> : label
}

function PreviewResource({ status, operationHint, removed = false, reversible = false, skillHintAnchor, resource, onRemove, disabled, onSkillModeChange, showPath = true }: { status?: string; operationHint?: string; removed?: boolean; reversible?: boolean; skillHintAnchor?: RefObject<HTMLElement | null>; onSkillModeChange?: (mode: SkillWriteMode) => void; resource: LibraryResource; onRemove: () => void; disabled: boolean; showPath?: boolean }) {
  const { t, i18n } = useTranslation()
  const metrics = resource.kind === 'skill' ? resource.skillMetrics : undefined
  return <div className={`project-preview-resource${removed ? ' is-removed' : ''}`}>
    {reversible ? <ReversibleRemove name={resource.name} removed={removed} onToggle={onRemove} disabled={disabled}><ResourcePreview item={libraryPreview(resource)} />{(status || resource.modified) && <ResourceStatus status={status ?? 'Modified'} kind={resource.kind} />}</ReversibleRemove> : <><button disabled={disabled} className="reversible-remove__button" type="button" onClick={onRemove} aria-label={t('newProject.remove', { name: resource.name })}></button>
    <span className="project-preview-resource__name" ><ResourcePreview item={libraryPreview(resource)} />{(status || resource.modified) && <ResourceStatus status={status ?? 'Modified'} kind={resource.kind} />}</span></>}
    {operationHint && <span className="project-plugin-target">{operationHint}</span>}
    {showPath && <span className="project-preview-resource__path" title={resource.path}>{resource.path}</span>}
    {resource.kind === 'instruction' && <span className="project-preview-resource__tokens">≈ {resource.estimatedTokens} {t('newProject.tokens')}</span>}
    {resource.kind === 'skill' && <span className="project-preview-resource__symlink">{!resource.modified && <SkillModeHint anchorRef={skillHintAnchor}><Checkbox className="form-checkbox--symlink" aria-label={`${t('newProject.symlink')}: ${resource.name}`} checked={resource.skillMode === 'symlink'} disabled={disabled || removed} onChange={event => onSkillModeChange?.(event.currentTarget.checked ? 'symlink' : 'copy')} /></SkillModeHint>}</span>}
    {metrics && <><span className="project-preview-resource__size">{resource.skillMode === 'symlink' ? '-' : formatFileSize(metrics.skillTotalBytes)}</span><span className="project-preview-resource__preload">≈ {formatNumber(estimateTokensFromBytes(metrics.preloadBytes), i18n.language)} {t('newProject.tokens')}</span></>}
  </div>
}
