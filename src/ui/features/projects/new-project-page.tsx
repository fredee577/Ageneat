import { useAgentResources } from '../../hooks/use-agent-ui'
import { PluginResourceType } from '../../components/plugin-resource-type'
import { notifyFieldError } from '../../components/field-validation'
import { InstructionFileEditor } from '../../components/instruction-file-editor'
import { createInstructionFiles, mergePendingInstructionFiles, reconcileInstructionModules } from '../../../application/instruction-files'
import type { InstructionFileDraft } from '../../../contracts/project-write'
import { formatPath } from '../../format-path'
import { ConfigurationReferenceDialog } from './configuration-reference-dialog'
import { recoverConfigurationBeforeEdit } from '../../../application/project-write'
import { resourceTextError } from '../../resource-text-error'
import { providerLogos } from '../library/api-key-detail'
import { filterLibraryBrowser, type LibraryBrowserData } from '../../../application/library-browser'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import { PresetEditorMode, type PresetEditorModeProps } from './preset-editor-mode'
import { PresetReadonlyDialog } from './preset-readonly-dialog'
import { presetAgent } from '../../../domain/preset-scope'
import { configurationEditRows, configurationResourceDrafts, nativeResourcePresentation, nextNativeResourceAction } from '../../../application/configuration-resources'
import { NativeResourceRow } from '../../components/configuration-resource-row'
import { ResourceStatus } from '../../components/resource-status'
import { editStatus } from '../../../application/resource-status'
import { PreviewResource } from '../../components/configuration-resource-row'
import { EditResourcePreview, ResourcePreviewScopeContext } from '../../components/resource-preview-card'
import { libraryPreview, nativePluginPreview } from '../../../application/resource-preview'
import type { ExistingProjectResource } from '../../../contracts/project-existing'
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
import { combineProjectResources, removeUnavailableConfigurationReferences, type PreparedProjectFolder } from '../../../application/project-folder'
import { StatusToast, useStatusToast } from '../../components/status-toast'
import { PresetControls } from './preset-controls'
import { PresetDialog } from './preset-dialog'
import { isPresetModified, mergeSavedPreset, presetReferences, type PreparedPreset } from '../../../application/preset-workflow'
import type { AppError } from '../../../contracts/app-error'
import type { ProjectGitIgnoreMode } from '../../../contracts/project-write'
import type { InitialSessionServices } from '../../../application/initial-session'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { filterLibraryResources, type ConfigurationLibraryServices } from '../../../application/project-library'
import type { LibraryCatalog, LibraryResource } from '../../../contracts/library'
import { agentDefinitions, type AgentId } from '../../../domain/agent'
import { Button } from '../../components/button'
import { Checkbox, Input, Radio, Textarea } from '../../components/form-controls'
import { AgentPicker } from '../../components/agent-picker'
import { LoadingDots } from '../../components/loading-dots'
import { ResourceList, ResourceListNotice } from '../../components/resource-list'
import { ResourcePreviewSection } from '../../components/resource-preview-section'
import { HoverInfo } from '../../components/hover-info'
import { formatFileSize } from '../../formatters/file-size'
import { estimateTokensFromBytes } from '../../../domain/token-estimate'
import { formatNumber } from '../../formatters/locale'

const agentIcons: Record<string, string> = {
  all: new URL('../../../../asset/agentlogo/all.svg', import.meta.url).href,
  claude: new URL('../../../../asset/agentlogo/claude.svg', import.meta.url).href,
  codex: new URL('../../../../asset/agentlogo/openai.svg', import.meta.url).href,
  pi: new URL('../../../../asset/agentlogo/pi.svg', import.meta.url).href,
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

type ProjectConfigurationPageProps = { loadApiKeyLibrary?: () => Promise<GatewayResult<LibraryBrowserData>>; pinSettings: LibraryPinSettings; defaultSkillWriteMode?: SkillWriteMode; scope?: 'project' | 'user'; initialProject?: { agentId: AgentId; path: string; presetId?: string }; onChooseProjectFolder: (defaultPath?: string) => Promise<string | null>; services: ConfigurationLibraryServices; initialSessions: InitialSessionServices; onCancel: () => void; onSaved: (project: { agentId: AgentId; path: string }) => void | Promise<void> }

export function ProjectConfigurationPage(props: ProjectConfigurationPageProps) {
  const [ready, setReady] = useState<{ path: string; services: ConfigurationLibraryServices } | null>(null)
  const { services, initialProject } = props
  const path = initialProject?.path
  useEffect(() => {
    let active = true
    if (path === undefined) return
    void recoverConfigurationBeforeEdit(services, path).catch(error => console.warn('Configuration recovery failed', error)).finally(() => { if (active) setReady({ path, services }) })
    return () => { active = false }
  }, [services, path])
  return path === undefined || (ready?.path === path && ready.services === services) ? <ProjectConfigurationEditor {...props} /> : null
}

export function ProjectConfigurationEditor({ loadApiKeyLibrary, pinSettings, defaultSkillWriteMode = 'symlink', scope = 'project', initialProject, onChooseProjectFolder, services, initialSessions, onCancel, onSaved }: ProjectConfigurationPageProps) {
  const { t, i18n } = useTranslation()
  const linkedTargets = useRef<Record<string, string | undefined>>({})
  const skillHintAnchor = useRef<HTMLSpanElement>(null)
  const [agentId, setAgentId] = useState<AgentId | null>(initialProject?.agentId ?? null)
  const [path, setPath] = useState(initialProject?.path ?? '')
  const [pathRequired, setPathRequired] = useState(false)
  const pathPickerRef = useRef<HTMLButtonElement>(null)
  const pendingInstructions = useRef<{ agentId: AgentId | null; files: InstructionFileDraft[]; selectedPath?: string } | null>(null)
  // 初始项目仅提供候选目录；是否为修改配置必须由 project-lock 决定。 / An initial project only provides a candidate directory; the lock decides whether this is a change.
  const [changeConfig, setChangeConfig] = useState(false)
  const [gitIgnoreMode, setGitIgnoreMode] = useState<ProjectGitIgnoreMode | null>(null)
  const [gitInfoExcludeAvailable, setGitInfoExcludeAvailable] = useState<boolean | null>(null)
  const [category, setCategory] = useState<string | null>(null)
  // API 配置入口移至 Overview，Edit 暂不展示或加载。 / API configuration moves to Overview; keep it hidden and unloaded in Edit.
  const showApiKeys = false
  const resourceCapability = useAgentResources(agentId ?? 'agentsSharedSkills', scope)
  const apiUnsupported = Boolean(agentId && services.supportsApiConfiguration?.(agentId, scope) === false)
  const pickerNotice = category === 'api' && apiUnsupported
    ? t('resourceList.apiScopeUnsupported', { agent: t(`initialization.agents.${agentId}`).replace(/^./u, letter => letter.toLocaleUpperCase()), scope: t(scope === 'project' ? 'resourceList.projectScope' : 'resourceList.userScope') })
    : category === 'plugin' && scope === 'user' ? t('resourceList.userPluginNotice') : null
  const [apiLibrary, setApiLibrary] = useState<LibraryBrowserData | null>(null)
  const [apiLoading, setApiLoading] = useState(false)
  const [apiFailed, setApiFailed] = useState(false)
  const [apiReload, setApiReload] = useState(0)
  useEffect(() => {
    if (!showApiKeys || apiUnsupported || category !== 'api' || !loadApiKeyLibrary) return
    let active = true
    setApiLoading(true); setApiFailed(false); setApiLibrary(null)
    void loadApiKeyLibrary().then(result => {
      if (!active) return
      if (result.ok) setApiLibrary(result.value)
      else setApiFailed(true)
    }).catch(() => { if (active) setApiFailed(true) }).finally(() => { if (active) setApiLoading(false) })
    return () => { active = false }
  }, [showApiKeys, apiUnsupported, category, loadApiKeyLibrary, apiReload])
  const [tag, setTag] = useState('')
  const [query, setQuery] = useState('')
  const [lockedIds, setLockedIds] = useState<ReadonlySet<string>>(new Set())
  const [modifiedIds, setModifiedIds] = useState<ReadonlySet<string>>(new Set())
  const [instructionSource, setInstructionSource] = useState<ProjectFile | null>(null)
  const [instructionReady, setInstructionReady] = useState(false)
  const [instructionSources, setInstructionSources] = useState<ProjectFile[]>([])
  const [instructionDrafts, setInstructionDrafts] = useState<InstructionFileDraft[]>([])
  const [selectedInstructionPath, setSelectedInstructionPath] = useState<string>()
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
  const [readonlyPreset, setReadonlyPreset] = useState<PreparedPreset | null>(null)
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
  const [referenceErrors, setReferenceErrors] = useState<PreparedProjectFolder | null>(null)
  const [ownershipRevision, setOwnershipRevision] = useState(0)
  const [pendingFolder, setPendingFolder] = useState<PreparedProjectFolder | null>(null)
  const folderOperation = useRef(false)
  const initialProjectPrepared = useRef(false)
  const finalizingInitialSession = useRef(false)
  const initialPresetPrepared = useRef(false)
  const interactionBusy = presetBusy || projectBusy || isChoosingProjectFolder || Boolean(pendingFolder)
  const presetOperation = useRef(false)
  const mounted = useRef(true)
  const [saveDialogOpen, setSaveDialogOpen] = useState(false)
  const [presetName, setPresetName] = useState('')
  const [presetNote, setPresetNote] = useState('')
  const [presetError, setPresetError] = useState<AppError | null>(null)
  const [returnToSaveDialog, setReturnToSaveDialog] = useState(false)
  const [initialSessionState, setInitialSessionState] = useState<'running' | 'applied' | InitialSessionOutcome | null>(null)
  const { notification, showToast, dismissToast } = useStatusToast()
  const [skillModes, setSkillModes] = useState<Record<string, SkillWriteMode>>({})
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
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
    if (path) setPathRequired(false)
    setInstructionReady(false); setInstructionSource(null); setInstructionSources([]); setInstructionDrafts([]); setSelectedInstructionPath(undefined); setRemovedIds(new Set())
    if (!agentId) return
    if (!path) {
      const target = services.instructionTypes?.(agentId).find(type => type.id === 'main')?.targets[scope]
      const mainPath = target?.kind === 'file' ? target.path : services.instructionTarget(agentId)
      if (mainPath) {
        const source: ProjectFile = { path: mainPath, bytes: null, hash: null }
        setInstructionSource(source); setInstructionSources([source]); setInstructionDrafts(createInstructionFiles([source]))
      }
      return
    }
    if (!services.loadInstructionFiles && !services.loadInstructionDraft) return
    const pending = pendingInstructions.current?.agentId === agentId ? pendingInstructions.current : null
    const load = services.loadInstructionFiles ? services.loadInstructionFiles(path, agentId) : services.loadInstructionDraft!(path, agentId).then(result => result.ok ? { ok: true as const, value: [result.value] } : result)
    void load.then(result => {
      if (!active) return
      if (!result.ok) { setConfigurationError(result.error); return }
      setInstructionSource(result.value[0]); setInstructionSources(result.value)
      setInstructionDrafts(pending ? mergePendingInstructionFiles(result.value, pending.files) : createInstructionFiles(result.value))
      if (pending) setSelectedInstructionPath(pending.selectedPath)
      pendingInstructions.current = null
      setInstructionReady(true)
    }).catch(() => { if (active) setConfigurationError({ code: 'operationFailed', params: { reason: 'readFailed' } }) })
    return () => { active = false }
  }, [path, agentId, scope, services])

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
  }, [scope, path, agentId, services, ownershipRevision])
  useEffect(() => {
    let active = true
    setExistingResources(null); setNativeActions({})
    if (!agentId || !path) return
    if (!services.loadExistingProjectResources) { setExistingResources([]); return }
    void services.loadExistingProjectResources(path, agentId).then(result => {
      if (!active) return
      if (result.ok) setExistingResources(result.value)
      else setConfigurationError(result.error)
    }).catch(() => { if (active) setConfigurationError({ code: 'operationFailed', params: { reason: 'readFailed' } }) })
    return () => { active = false }
  }, [scope, path, agentId, services, ownershipRevision])
  const { native: nativeDrafts, nativeIds, adopted: adoptedNative, input: nativeInput } = configurationResourceDrafts(existingResources ?? [], nativeActions)
  const toggleNativeRemoval = (id: string) => setNativeActions(current => ({ ...current, [id]: nextNativeResourceAction(nativeDrafts.find(row => row.resourceId === id)!) }))
  const toggleExistingPlugin = (identifier: string) => setRemovedExistingPlugins(current => {
    const next = new Set(current)
    if (next.has(identifier)) next.delete(identifier); else next.add(identifier)
    return next
  })
  const existingPluginIdentifiers = new Set(existingPlugins?.map(plugin => plugin.identifier))
  const removedNative = existingPlugins?.filter(plugin => removedExistingPlugins.has(plugin.identifier)) ?? []
  const resources = state.status === 'ready' ? state.catalog.resources.map(resource => ({ ...resource, previewTarget: existingResources?.some(row => row.resourceId === resource.id) ? existingResources.find(row => row.resourceId === resource.id)?.target : linkedTargets.current[resource.id], modified: modifiedIds.has(resource.id), skillMode: skillModes[resource.id] ?? defaultSkillWriteMode })) : []
  // 仅已入库 Plugin 可纳管；未收录条目保留原生配置。 / Only Library plugins may join Lock.
  const retainedPluginResources = resources.filter(resource => resource.kind === 'plugin' && existingPluginIdentifiers.has(resource.pluginIdentifier ?? '') && !removedExistingPlugins.has(resource.pluginIdentifier!))
  const pluginRemoval = existingPlugins?.length && (removedNative.length || retainedPluginResources.length) ? { path: existingPlugins[0].filePath, expectedHash: existingPlugins[0].hash, identifiers: removedNative.map(plugin => plugin.identifier), retainedIdentifiers: retainedPluginResources.map(resource => resource.pluginIdentifier!) } : undefined
  const selected = [...selectedIds].flatMap((id) => resources.find((resource) => resource.id === id) ?? [])
  const instructions = selected.filter((resource) => resource.kind === 'instruction')
  const skills = selected.filter((resource) => resource.kind === 'skill')
  const instructionFiles = reconcileInstructionModules(instructionDrafts, instructions.map(resource => resource.id), selectedInstructionPath)
  if (!path) pendingInstructions.current = { agentId, files: instructionFiles, selectedPath: selectedInstructionPath }
  const activeInstructionIds = new Set(instructionFiles.filter(file => !file.removed).flatMap(file => file.blocks.flatMap(block => block.kind === 'resource' ? [block.resourceId] : [])))
  const toggleRemoved = (id: string) => setRemovedIds(current => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const activeSelected = [...new Map([...selected, ...retainedPluginResources].map(resource => [resource.id, resource])).values()].filter(resource => !nativeIds.has(resource.id) && !(scope === 'project' && resource.kind === 'plugin' && existingPlugins?.some(plugin => plugin.identifier === resource.pluginIdentifier && removedExistingPlugins.has(plugin.identifier))) && !removedIds.has(resource.id) && (resource.kind !== 'instruction' || activeInstructionIds.has(resource.id)))
  const pickerResources = (agentId ? services.pickerResources?.(agentId, resources) ?? resources : resources).filter(resource => !resource.archivedAt && (scope !== 'user' || resource.kind !== 'plugin'))
  const tags = useMemo(() => [...new Set(pickerResources.filter((resource) => resource.kind === category).flatMap((resource) => resource.tags))].sort(), [pickerResources, category])
  const visible = orderPinnedResources(filterLibraryResources(pickerResources, category ?? '', query, tag), pins)
  const presetSelected = scope === 'user' ? [...activeSelected, ...resources.filter(resource => resource.kind === 'plugin' && userPlugins?.plugins.some(plugin => plugin.identifier === resource.pluginIdentifier && !plugin.readOnly && plugin.validation.passed && (pluginStates[plugin.identifier] ?? plugin.enabled)))] : activeSelected
  const modified = isPresetModified(appliedPreset, agentId, presetSelected)
  const references = presetReferences(activeSelected)
  const canSavePreset = Boolean(agentId && presetReferences(presetSelected).ok && selected.length === selectedIds.size && state.status === 'ready')
  const canUpdatePreset = canSavePreset && modified && Boolean(appliedPreset)
  const presetErrorMessage = presetError ? resourceTextError(presetError, t) ?? t(`preset.errors.${presetError.params.reason ?? 'saveFailed'}`, { defaultValue: t('preset.errors.saveFailed'), resourceId: presetError.params.resourceId ?? '' }) : ''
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
  const commitPreset = (prepared: PreparedPreset, confirmed = false) => {
    if (!confirmed && prepared.skippedReadonly?.length) { setPendingPreset(null); setReadonlyPreset(prepared); return }
    if (!prepared.selection.length && prepared.skippedReadonly?.length) return
    if (!prepared.selection.length && confirmed) return
    setNativeActions(current => ({ ...current, ...Object.fromEntries(prepared.selection.filter(resource => nativeIds.has(resource.id)).map(resource => [resource.id, 'library' as const])) }))
    setRemovedExistingPlugins(current => new Set([...current].filter(identifier => !prepared.selection.some(resource => resource.kind === 'plugin' && resource.pluginIdentifier === identifier))))
    setAgentId(prepared.agentId ?? (prepared.resource.preset!.agentId === 'all' ? agentId : prepared.resource.preset!.agentId))
    setState({ status: 'ready', catalog: prepared.catalog })
    setSelectedIds(new Set(prepared.selection.filter(resource => scope !== 'user' || resource.kind !== 'plugin').map((resource) => resource.id)))
    if (scope === 'user' && userPlugins) {
      const applied = applyPresetPluginStates(userPlugins, pluginStates, prepared.pluginIdentifiers ?? [])
      setPluginStates(applied.enabled); setPluginIssues(applied.issues)
    }
    setSkillModes(prepared.resource.preset?.skillModes ?? {})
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
      const result = await services.preparePreset(id, agentId ?? undefined)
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
      const result = await services.savePreset({ agentId, selectedIds: presetSelected.map(resource => resource.id), name: presetName, note: presetNote, skillModes: Object.fromEntries(presetSelected.filter(resource => resource.kind === 'skill').map(resource => [resource.id, resource.skillMode ?? defaultSkillWriteMode])), ...(update && appliedPreset ? { current: appliedPreset } : {}) })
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
    linkedTargets.current = {}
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
        linkedTargets.current = {}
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
    linkedTargets.current = Object.fromEntries(folder.selection.map(resource => [resource.id, resource.previewTarget]))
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
    if (folder.skippedResources?.length) setReferenceErrors(folder)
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
    void services.preparePreset(initialProject.presetId, initialProject.agentId).then((result) => {
      if (!mounted.current) return
      if (result.ok) commitPreset(result.value)
      else showPresetError(result.error)
    }).catch(() => { if (mounted.current) showPresetError({ code: 'operationFailed', params: { reason: 'readFailed' } }) })
  }, [agentId, initialProject, services, state, scope, userPlugins])
  const toggleResource = (id: string) => {
    if (interactionBusy) return
    const native = nativeDrafts.find(resource => resource.resourceId === id)
    if (native) { setNativeActions(current => ({ ...current, [id]: nextNativeResourceAction(native, true) })); return }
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
      displayOnly={category === 'api'}
      categories={categories.filter(id => id === 'api' ? showApiKeys : id === 'preset' || resourceCapability(id)).map((id) => ({ id, label: t(`newProject.categories.${id}`) }))}
      activeCategory={category} onCategoryChange={changeCategory} query={query} onQueryChange={setQuery}
      tags={pickerNotice || category === 'api' ? [] : tags} activeTag={tag} onTagChange={setTag} selectedIds={category === 'preset' ? new Set(appliedPreset && !modified ? [appliedPreset.id] : []) : new Set([...selectedIds].filter(id => !nativeIds.has(id) && !removedIds.has(id) && !existingPluginIdentifiers.has(resources.find(resource => resource.id === id)?.pluginIdentifier ?? '')).concat(adoptedNative.map(resource => resource.resourceId)).concat(resources.filter(resource => resource.kind === 'plugin' && existingPluginIdentifiers.has(resource.pluginIdentifier ?? '') && !removedExistingPlugins.has(resource.pluginIdentifier!)).map(resource => resource.id)))}
      onToggleItem={category === 'api' ? () => {} : category === 'preset' ? (id) => void applyPreset(id) : toggleResource}
      items={pickerNotice ? [] : category === 'api' ? filterLibraryBrowser(apiLibrary?.items ?? [], 'apiKey', tag, query, pins).map(item => ({ id: item.id, label: item.name, description: item.description, icon: item.apiKey ? providerLogos[item.apiKey.providerId] : undefined })) : visible.map((resource) => ({ id: resource.id, label: resource.name, preview: libraryPreview(resource), description: resource.description, disabled: interactionBusy || resource.disabled, icon: resource.preset ? agentIcons[presetAgent(resource.preset)] : undefined }))}
      loading={pickerNotice ? false : category === 'api' ? apiLoading : state.status === 'loading'} emptyMessage={category === 'api' ? t('newProject.emptyResources') : emptyMessage}
      status={pickerNotice ? <ResourceListNotice message={pickerNotice} /> : category === 'api' ? apiFailed ? <div className="resource-list__message resource-list__message--error" role="alert"><p>{t('newProject.loadFailed')}</p><Button onClick={() => setApiReload(value => value + 1)}>{t('newProject.retry')}</Button></div> : undefined : state.status === 'loading' ? <p className="resource-list__message" role="status">{t('newProject.loading')}<LoadingDots /></p>
        : state.status === 'error' && scope === 'project' ? <div className="resource-list__message resource-list__message--error" role="alert"><p>{t('newProject.loadFailed')}</p><Button onClick={() => setReload((value) => value + 1)}>{t('newProject.retry')}</Button></div> : undefined}
    />}
    <section className="project-preview" aria-labelledby="new-project-title">
      <header className="project-preview__header"><h1 id="new-project-title">{t(scope === 'user' ? 'agentsPage.configurationTitle' : changeConfig ? 'newProject.changeConfig' : 'newProject.title')}</h1>
        <PresetControls current={appliedPreset} agentIcons={agentIcons} modified={modified} busy={interactionBusy || state.status !== 'ready'}
          canUpdate={canUpdatePreset} canSave={canSavePreset}
          onUpdate={() => void saveCurrentPreset(true)}
          onSave={() => { setPresetName(''); setPresetNote(''); setPresetError(null); setReturnToSaveDialog(false); setSaveDialogOpen(true) }} />
      </header>
      {scope === 'user' ? <div className="agents-content__identity agent-config__identity">{agentId && <img src={agentIcons[agentId]} alt="" />}<span>{t(`initialization.agents.${agentId}`)}</span></div> : <div className="project-preview__fields">
        <div className="project-field"><span>{t('newProject.path')}<span className="modal-api-form__required" aria-hidden="true">*</span></span><button ref={pathPickerRef} aria-invalid={pathRequired && !path} aria-label={t('newProject.path')} className={`project-path-picker${path ? '' : ' is-placeholder'}`} disabled={isChoosingProjectFolder || interactionBusy} onClick={() => void chooseProjectFolder()} type="button">{formatPath(path) || t('newProject.pathPlaceholder')}</button></div>
        <div className="project-field"><span>{t('newProject.agent')}<span className="modal-api-form__required" aria-hidden="true">*</span></span><AgentPicker disabled={interactionBusy} label={t('newProject.agent')} onChange={(id) => chooseAgent(id as AgentId)} options={availableProjectAgents.map((agent) => ({ id: agent.id, icon: agentIcons[agent.id], label: t(`initialization.agents.${agent.id}`) }))} value={agentId ?? ''} /></div>
      </div>}
      <div className="project-preview__groups" aria-label={t('newProject.preview')}>
        <div className="project-preview__groups-content">
          {resourceCapability('instruction') && <ResourcePreviewSection title={t('newProject.categories.instruction').toUpperCase()}>
          <InstructionFileEditor files={instructionFiles} sources={instructionSources} resources={resources} types={agentId ? services.instructionTypes?.(agentId) ?? [] : []} scope={scope} busy={interactionBusy} onChange={setInstructionDrafts} selectedPath={selectedInstructionPath} onLatest={(path, previousPath) => setSelectedInstructionPath(current => !previousPath || current === previousPath ? path : current)} onRemoveResource={id => setSelectedIds(current => { const next = new Set(current); next.delete(id); return next })} />
          </ResourcePreviewSection>}
          {previewKinds.filter(kind => resourceCapability(kind)).map((kind) => <ResourcePreviewSection title={t(`newProject.categories.${kind}`).toUpperCase()} key={kind}>
          {kind === 'skill' && (skills.length > 0 || nativeDrafts.some(resource => resource.kind === 'skill')) && <div className="project-preview-resource__metrics-header project-preview-resource__metrics-header--skill">
            <span /><span className="project-preview-resource__symlink"><SkillModeHint><span ref={skillHintAnchor}>{t('newProject.symlink')}</span></SkillModeHint></span><span className="project-preview-resource__size-header"><HoverInfo content={t('newProject.skillMetrics.sizeHint')}><span>{t('newProject.skillMetrics.size')}</span></HoverInfo></span><HoverInfo direction="left" content={t('newProject.skillMetrics.preloadHint')}><span>{t('newProject.skillMetrics.preload')}</span></HoverInfo>
          </div>}
          {kind === 'plugin' && scope === 'user' ? <>
            {pluginIssues.map(issue => <p className="user-plugin-reason" role="status" key={issue.identifier}>{issue.identifier}: {t(`userPlugins.reasons.${issue.reason}`)}</p>)}
            {userPlugins?.incomplete && <p className="user-plugin-reason">{t('userPlugins.incomplete')}</p>}
            {userPlugins?.plugins.filter(plugin => !plugin.readOnly).map(plugin => <div className="project-preview-resource projects-overview-plugin" key={plugin.identifier}>
              <span className="project-preview-resource__name"><EditResourcePreview item={nativePluginPreview(plugin, resources)} /><PluginResourceType type={plugin.resourceType} />{!plugin.validation.passed && <span className="user-plugin-reason">{t(`userPlugins.reasons.${plugin.validation.configuration.reason ?? plugin.validation.installationCheck.reason ?? 'installationUnconfirmed'}`)}</span>}</span>
              {plugin.enabled === null ? <span className="user-plugin-reason">{t('userPlugins.unknown')}</span> : <Switch label={t('userPlugins.enable', { name: plugin.name })} checked={pluginStates[plugin.identifier] ?? plugin.enabled} disabled={interactionBusy || !plugin.validation.passed} onCheckedChange={enabled => setPluginStates(current => ({ ...current, [plugin.identifier]: enabled }))} />}
            </div>)}
          </> : <>
          {kind === 'plugin' && scope === 'project' && existingPlugins?.map(plugin => <div className="project-preview-resource" key={`existing:${plugin.identifier}`}><ReversibleRemove name={plugin.name} removed={removedExistingPlugins.has(plugin.identifier)} disabled={interactionBusy} onToggle={() => toggleExistingPlugin(plugin.identifier)}><span><EditResourcePreview item={nativePluginPreview(plugin, resources)} /><PluginResourceType type={plugin.resourceType} /> {!plugin.managed && <ResourceStatus status="existing" kind="plugin" />}</span></ReversibleRemove></div>)}
          {configurationEditRows(nativeDrafts.filter(resource => resource.kind === kind), selected.filter((resource) => resource.kind === kind && !nativeIds.has(resource.id) && !(kind === 'plugin' && scope === 'project' && existingPluginIdentifiers.has(resource.pluginIdentifier ?? '')))).map(row => {
            if (row.native) { const resource = row.native; return <NativeResourceRow key={`native:${resource.resourceId}`} resource={resource} mode={skillModes[resource.resourceId]} disabled={interactionBusy} skillHintAnchor={skillHintAnchor} onRemove={() => toggleNativeRemoval(resource.resourceId)} onModeChange={mode => setSkillModes(current => ({ ...current, [resource.resourceId]: mode }))} /> }
            const resource = row.selected; return <PreviewResource status={editStatus(lockedIds.has(resource.id), resource.modified, existingResources?.find(row => row.resourceId === resource.id)?.status)} operationHint={kind === 'plugin' && scope === 'project' && !lockedIds.has(resource.id) && agentId && services.pluginConfigurationPath?.(agentId) ? t('newProject.addToProject', { path: services.pluginConfigurationPath(agentId) }) : undefined} removed={removedIds.has(resource.id)} reversible={Boolean(resource.modified) || lockedIds.has(resource.id)} skillHintAnchor={skillHintAnchor} onSkillModeChange={mode => setSkillModes(current => ({ ...current, [resource.id]: mode }))} disabled={interactionBusy || Boolean(resource.disabled)} resource={resource} key={resource.id} showPath={false} onRemove={() => toggleResource(resource.id)} />
          })}</>}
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
          <div className="project-preview__actions"><Button className={!agentId ? 'project-preview__cancel--step' : undefined} variant="secondary" disabled={interactionBusy || Boolean(initialSessionState)} onClick={onCancel}>{t('newProject.cancel')}</Button><ProjectWriteControls onMissingPath={() => { setPathRequired(true); notifyFieldError(pathPickerRef.current) }} existingResources={nativeInput} pluginRemoval={scope === 'project' ? pluginRemoval : undefined} initialSessions={scope === 'project' && !initialProject ? initialSessions : undefined} pluginState={scope === 'user' ? userPluginDraft(userPlugins, pluginStates) : undefined} removedResources={[...removedIds].filter(id => modifiedIds.has(id))} instructionFiles={instructionReady ? instructionFiles : undefined} instruction={instructionSource ? { path: instructionSource.path, expectedHash: instructionSource.hash, keepExisting: true, removed: false } : undefined} skillModes={Object.fromEntries([...activeSelected.filter(resource => resource.kind === 'skill').map(resource => [resource.id, resource.skillMode]), ...adoptedNative.filter(resource => resource.kind === 'skill').map(resource => [resource.resourceId, nativeResourcePresentation(resource, skillModes[resource.resourceId]).mode])])} scope={scope} readyToPrepare={configurationReady && instructionReady && (scope !== 'user' || userPlugins !== null) && existingResources !== null && (scope !== 'project' || existingPlugins !== null)} path={path} agentId={agentId} resources={[...(references.ok ? references.value : []), ...adoptedNative.map(resource => ({ resourceId: resource.resourceId }))]} gitIgnoreMode={gitIgnoreMode} disabled={presetBusy || isChoosingProjectFolder || Boolean(pendingFolder) || Boolean(initialSessionState)} services={services} onBusyChange={setProjectBusy} onSaved={(result) => { void handleProjectSaved(result) }} onNoChanges={onCancel} changeConfig={scope === 'user' || changeConfig} /></div>
        </div>
      </footer>
    </section>
  </div>
    {referenceErrors?.skippedResources?.length && <ConfigurationReferenceDialog items={referenceErrors.skippedResources} onDismiss={() => setReferenceErrors(null)} remove={async ids => {
      if (!agentId || state.status !== 'ready') return { ok: false, error: { code: 'invalidRequest', params: {} } }
      const result = await removeUnavailableConfigurationReferences(services, referenceErrors, agentId, state.catalog, ids)
      if (!result.ok) return result
      setOwnershipRevision(value => value + 1)
      setReferenceErrors(result.value?.skippedResources?.length ? result.value : null)
      return { ok: true, value: undefined }

    }} />}
    {configurationError && <ActionDialog title={t(configurationError.params.reason === 'homeFolder' ? 'projectWrite.folderErrorTitle' : scope === 'user' ? 'agentWrite.errorTitle' : 'projectWrite.errorTitle')} onClose={() => { setConfigurationError(null); if (savedWithIssues && agentId) void onSaved({ agentId, path }) }}
      footer={<Button onClick={() => { setConfigurationError(null); if (savedWithIssues && agentId) void onSaved({ agentId, path }) }}>{t(configurationError.params.reason === 'homeFolder' ? 'projectWrite.folderErrorConfirm' : 'operationError.close')}</Button>}>
      <p>{t(`projectWrite.errors.${configurationError.params.reason ?? 'writeFailed'}`, { defaultValue: t('projectWrite.errors.writeFailed'), path: formatPath(String(configurationError.params.path ?? '')) })}</p>
      {configurationError.params.reason !== 'homeFolder' && configurationError.params.path && <code>{formatPath(String(configurationError.params.path ?? ''))}</code>}
    </ActionDialog>}
    {pendingFolder && <ActionDialog title={t('newProject.folderConfigTitle')} onClose={() => setPendingFolder(null)}
      footer={<><Button variant="secondary" onClick={() => setPendingFolder(null)}>{t('preset.cancel')}</Button><Button variant="secondary" onClick={() => commitFolder(pendingFolder, 'merge')}>{t('newProject.merge')}</Button><Button onClick={() => commitFolder(pendingFolder, 'replace')}>{t('newProject.replace')}</Button></>}>
      <p>{t('newProject.folderConfigQuestion')}</p>
    </ActionDialog>}
    {readonlyPreset && <PresetReadonlyDialog prepared={readonlyPreset} remove={services.removeReadonlyPresetReferences} onDone={prepared => {
      setReadonlyPreset(null)
      if (!prepared.selection.length) {
        setState(current => current.status === 'ready' ? { ...current, catalog: mergeSavedPreset(current.catalog, prepared.resource) } : current)
        if (appliedPreset?.id === prepared.resource.id) setAppliedPreset(prepared.resource)
        return
      }
      commitPreset(prepared, true)
    }} />}
    {pendingPreset && <PresetDialog title={t('preset.apply')} onClose={cancelPreset}
      footer={<><Button variant="secondary" onClick={cancelPreset}>{t('preset.cancel')}</Button><Button onClick={() => commitPreset(pendingPreset)}>{t('preset.apply')}</Button></>}>
      <p>{t('preset.confirmApply', { name: pendingPreset.resource.name })}</p>
    </PresetDialog>}
    {saveDialogOpen && <PresetDialog title={t('preset.saveNew')} busy={presetBusy} onClose={() => setSaveDialogOpen(false)}
      footer={<><Button variant="secondary" disabled={interactionBusy} onClick={() => setSaveDialogOpen(false)}>{t('preset.cancel')}</Button><Button type="submit" form="save-preset-form" disabled={presetBusy || !presetName.trim()}>{t(presetBusy ? 'preset.saving' : 'preset.save')}</Button></>}>
      <form id="save-preset-form" onSubmit={(event) => { event.preventDefault(); void saveCurrentPreset(false) }}>
        <label>{t('preset.name')}<Input required disabled={interactionBusy} value={presetName} onChange={(event) => setPresetName(event.target.value)} /></label>
        <label>{t('libraryPage.note')}<Textarea disabled={interactionBusy} value={presetNote} onChange={(event) => setPresetNote(event.target.value)} /></label>
      </form>
    </PresetDialog>}
    {presetError && <ActionDialog title={t('preset.errorTitle')} onClose={closePresetError}
      footer={<Button onClick={closePresetError}>{t('operationError.close')}</Button>}><p>{presetErrorMessage}</p></ActionDialog>}
  </ResourcePreviewScopeContext.Provider>
}

// Preset 模式只接收预设服务，不挂载项目扫描和写入流程。 / Preset mode receives only preset services and never mounts project workflows.
export function NewProjectPage(props: React.ComponentProps<typeof ProjectConfigurationPage> | ({ mode: 'preset' } & PresetEditorModeProps)) {
  return 'mode' in props ? <PresetEditorMode {...props} /> : <ProjectConfigurationPage {...props} />
}
