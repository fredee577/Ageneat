import { NativeInstructionContext, NativeInstructionDialog } from '../../components/native-instruction-dialog'
import type { NativeInstructionTarget } from '../../../contracts/instruction-overview'
import { ResourcePreview, ResourcePreviewScopeContext } from '../../components/resource-preview-card'
import { libraryPreview, nativePluginPreview } from '../../../application/resource-preview'
import { ResourceLockIndicator } from '../../components/resource-lock-indicator'
import type { AutoImportView } from '../../../contracts/project-auto-import'
import type { StatusToastIcon, StatusToastVariant } from '../../components/status-toast'
import { Switch } from '../../components/switch'
import type { ProjectPlugin } from '../../../contracts/project-plugin'
import { IconButton } from '../../components/icon-button'
import { SkillModeHint } from './skill-mode-hint'
import { DottedDivider } from '../../components/dotted-divider'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectListItem } from '../../../contracts/project-discovery'
import type { LibraryResource } from '../../../contracts/library'
import type { ProjectLibraryServices } from '../../../application/project-library'
import { loadProjectOverview, type ProjectOverviewData } from '../../../application/project-overview'
import { presetReferences, type PreparedPreset } from '../../../application/preset-workflow'
import { ProjectWriteControls } from './project-write-controls'
import { ResourcePreviewSection } from '../../components/resource-preview-section'
import { Button } from '../../components/button'
import { Select } from '../../components/form-controls'
import { HoverInfo } from '../../components/hover-info'
import { formatFileSize } from '../../formatters/file-size'
import { estimateTokensFromBytes } from '../../../domain/token-estimate'
import { formatNumber } from '../../formatters/locale'

const editIcon = new URL('../../../../asset/square-pen.svg', import.meta.url).href
const checkIcon = new URL('../../../../asset/check.svg', import.meta.url).href
const plusIcon = new URL('../../../../asset/plus.svg', import.meta.url).href

type OverviewState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: ProjectOverviewData }

export function ProjectOverview(props: Parameters<typeof ProjectOverviewContent>[0]) {
  return <ResourcePreviewScopeContext.Provider value={{ agentId: props.project.agentId, scope: 'project', projectPath: props.project.path ?? '', revision: String(props.importRound ?? 0) }}><ProjectOverviewContent {...props} /></ResourcePreviewScopeContext.Provider>
}

function ProjectOverviewContent({ autoImportEnabled = false, importRound = 0, project, services, onCustomConfig, onSaved, onNotice }: {
  autoImportEnabled?: boolean
  importRound?: number
  project: ProjectListItem
  services: ProjectLibraryServices
  onCustomConfig: () => void
  onSaved: () => void
  onNotice: (message: string, variant?: StatusToastVariant, icon?: StatusToastIcon) => void
}) {
  const { t } = useTranslation()
  const [state, setState] = useState<OverviewState>({ status: 'loading' })
  const [imports, setImports] = useState<{ key: string; view: AutoImportView } | null>(null)
  const importKey = JSON.stringify([project.agentId, project.path, importRound])
  const importView = autoImportEnabled && imports?.key === importKey ? imports.view : undefined
  useEffect(() => {
    const service = services.autoImport
    if (!service) return
    service.setEnabled(autoImportEnabled)
    if (!project.path || project.isHomeDirectory || project.pathStatus && project.pathStatus !== 'available') { service.clearCurrent(); return }
    return service.open(project.path, project.agentId, view => setImports({ key: importKey, view }))
  }, [autoImportEnabled, importKey, project.isHomeDirectory, project.pathStatus, services.autoImport])

  const [pluginBusy, setPluginBusy] = useState(false)
  const pluginSaving = useRef(false)
  const generation = useRef(0)
  const [fastPreset, setFastPreset] = useState<PreparedPreset | null>(null)
  const [fastPresetBusy, setFastPresetBusy] = useState(false)

  useEffect(() => {
    if (project.isHomeDirectory || (project.pathStatus && project.pathStatus !== 'available')) return
    let active = true
    const currentGeneration = ++generation.current
    setState({ status: 'loading' })
    setFastPreset(null)
    void loadProjectOverview(project, services).then((result) => {
      if (!active) return
      setState(result.ok ? { status: 'ready', data: result.value } : { status: 'error' })
    }).catch(() => { if (active) setState({ status: 'error' }) })
    return () => { active = false; if (generation.current === currentGeneration) generation.current++ }
  }, [project, services])

  const presets = useMemo(() => state.status === 'ready'
    ? state.data.catalog.resources.filter((resource) => resource.kind === 'preset' && resource.preset?.agentId === project.agentId)
    : [], [project.agentId, state])
  const fastPresetReferences = presetReferences(fastPreset?.selection ?? [])
  const chooseFastPreset = async (presetId: string) => {
    setFastPreset(null)
    if (!presetId) return
    setFastPresetBusy(true)
    try {
      const result = await services.preparePreset(presetId)
      if (result.ok) setFastPreset(result.value)
      else onNotice(t('preset.errors.missingPreset'))
    } catch { onNotice(t('preset.errors.readFailed')) }
    finally { setFastPresetBusy(false) }
  }

  const togglePlugin = async (plugin: ProjectPlugin, enabled: boolean) => {
    if (pluginSaving.current || !project.path || !services.setProjectPluginEnabled || !services.loadProjectPlugins) return
    const currentGeneration = generation.current
    pluginSaving.current = true; setPluginBusy(true)
    try {
      const result = await services.setProjectPluginEnabled(project.path, project.agentId, plugin, enabled)
      if (generation.current !== currentGeneration) return
      if (result.ok) onNotice(t(enabled ? 'projects.pluginEnabled' : 'projects.pluginDisabled', { name: plugin.name }), enabled ? 'success' : 'error', enabled ? 'success' : 'ban')
      else onNotice(t('projects.failed'), 'error')
      const refreshed = await services.loadProjectPlugins(project.path, project.agentId)
      if (generation.current !== currentGeneration) return
      if (refreshed.ok) setState(current => current.status === 'ready' ? { ...current, data: { ...current.data, plugins: refreshed.value } } : current)
      else onNotice(t('projects.failed'))
    } catch { if (generation.current === currentGeneration) onNotice(t('projects.failed')) }
    finally { pluginSaving.current = false; setPluginBusy(false) }
  }
  const pluginControls = state.status === 'ready' && services.loadProjectPlugins ? { plugins: state.data.plugins ?? [], busy: pluginBusy, onToggle: togglePlugin } : undefined

  if (project.pathStatus && project.pathStatus !== 'available') return <p className="projects-overview-message">{t(`projects.pathErrors.${project.pathStatus}`)}</p>
  if (project.isHomeDirectory) return <div className="projects-overview-unmanaged">
    <DottedDivider className="projects-overview-divider" />
    <div className="projects-overview-inherit">
      <p><span aria-hidden="true" className="projects-overview-inherit__icon" />{t('projects.inheritUserScope', { agentName: t(`initialization.agents.${project.agentId}`) })}</p>
    </div>
  </div>
  if (state.status === 'loading') return <p className="projects-overview-message">{t('projects.loading')}</p>
  if (state.status === 'error') return <><p className="projects-overview-message">{t('projects.failed')}</p><ManagedResources showLockIndicators hasProjectLock={Boolean(project.managed)} resources={[]} autoImports={importView} hideEmpty /></>
  if (project.managed) return <ManagedResources showLockIndicators hasProjectLock={Boolean(project.managed)} autoImports={importView} catalogResources={state.data.catalog.resources} pluginControls={pluginControls} resources={state.data.resources} nativeInstructions />

  return <div className="projects-overview-unmanaged">
    <DottedDivider className="projects-overview-divider" />
    <div className="projects-overview-unmanaged__sections">
      <div className="projects-overview-create">
        <div className="projects-overview-fast-preset">
          <span>{t('projects.fastPreset')}</span>
          <Select className={!fastPreset ? 'is-placeholder' : undefined} label={t('projects.fastPreset')} disabled={!presets.length || fastPresetBusy} onChange={(value) => void chooseFastPreset(value)} options={[{ value: '', label: t('projects.choosePreset') }, ...presets.map((preset) => ({ value: preset.id, label: preset.name }))]} value={fastPreset?.resource.id ?? ''} />
          <ProjectWriteControls
            agentId={project.agentId}
            checkPendingOnMount={false}
            changeConfig
            disabled={fastPresetBusy || !fastPreset || !fastPresetReferences.ok}
            gitIgnoreMode={null}
            onBusyChange={() => undefined}
            onSaved={onSaved}
            path={project.path ?? ''}
            resources={fastPresetReferences.ok ? fastPresetReferences.value : []}
            services={services}
          />
        </div>
        <div className="projects-overview-custom-group">
          <Button className="projects-overview-custom" onClick={onCustomConfig}><img alt="" src={plusIcon} />{t('projects.newCustomConfig')}</Button>
          <p>{t('projects.notManagedYet')}</p>
        </div>
      </div>

    </div>
    <ManagedResources showLockIndicators hasProjectLock={Boolean(project.managed)} autoImports={importView} catalogResources={state.data.catalog.resources} pluginControls={pluginControls} resources={state.data.resources} nativeInstructions hideEmpty />
  </div>
}


export function ManagedResources({ onInstructionSaved, catalogResources = [], hasProjectLock = false, showLockIndicators = false, autoImports, pluginContent, pluginControls, resources, hideEmpty = false, nativeInstructions = false }: { onInstructionSaved?: (resource: LibraryResource) => void; catalogResources?: readonly LibraryResource[]; hasProjectLock?: boolean; showLockIndicators?: boolean; autoImports?: AutoImportView; pluginContent?: import('react').ReactNode; pluginControls?: { plugins: ProjectPlugin[]; busy: boolean; onToggle: (plugin: ProjectPlugin, enabled: boolean) => void }; resources: readonly LibraryResource[]; hideEmpty?: boolean; nativeInstructions?: boolean }) {
  const { t } = useTranslation()
  const editorServices = useContext(NativeInstructionContext)
  const scope = useContext(ResourcePreviewScopeContext)
  const [editing, setEditing] = useState<{ target: NativeInstructionTarget; resource: LibraryResource } | null>(null)
  const [updated, setUpdated] = useState<Record<string, LibraryResource>>({})

  const instructions = resources.filter((resource) => resource.kind === 'instruction' && (!nativeInstructions || resource.instructionFile))
  const skills = resources.filter((resource) => resource.kind === 'skill')
  const plugins = resources.filter((resource) => resource.kind === 'plugin')
  const mcps = resources.filter((resource) => resource.kind === 'mcp')
  const discovered = (kind: 'skill' | 'mcp') => autoImports?.rows.filter(row => row.kind === kind && !resources.some(resource => resource.id === row.resourceId)) ?? []
  const issues = (kind: string) => autoImports?.issues.filter(issue => issue.kind === kind) ?? []
  const extra = (kind: 'skill' | 'mcp') => <>
    {issues(kind).map((issue, index) => <ImportFailure key={`${issue.path}:${index}`} name={issue.path} reason={issue.reason} />)}
    {discovered(kind).map((row, index) => <div className="project-preview-resource" key={`${row.resourceId}:${index}`}><span className="project-preview-resource__name"><ResourcePreview showStatus item={{ name: row.name, kind: row.kind, path: row.path, source: { path: row.path, resourceId: row.resourceId, native: true }, status: [[t('projects.currentStatus'), row.status ? ({ notInLibrary: t('newProject.notInLibrary'), importing: t('projects.importing'), added: t('projects.addedToLibrary'), failed: t('projects.importFailed') })[row.status] : undefined], [t('projects.management'), t('projects.unmanaged')], [t('projects.configurationPath'), row.path], [t('projects.reason'), row.error]] }} />{showLockIndicators && <ResourceLockIndicator hasProjectLock={hasProjectLock} locked={false} />}</span>{row.status === 'failed' ? <ImportFailure reason={row.error ?? 'writeFailed'} /> : row.status && <span className={`project-import-status is-${row.status}`}>{row.status === 'added' ? t('projects.addedToLibrary') : row.status === 'importing' ? t('projects.importing') : t('newProject.notInLibrary')}</span>}</div>)}
  </>
  return <div className="projects-overview-resources">
    {editing && <NativeInstructionDialog target={editing.target} onClose={() => setEditing(null)} onSaved={body => {
      const resource = { ...editing.resource, body, estimatedTokens: body.trim() ? estimateTokensFromBytes(new TextEncoder().encode(body).length) : 0, instructionFile: { empty: !body.trim() } }
      setUpdated(current => ({ ...current, [resource.id]: resource })); onInstructionSaved?.(resource)
    }} />}
    {autoImports?.issues.filter(issue => issue.kind === 'project' || issue.kind === 'library').map((issue, index) => <ImportFailure key={index} name={issue.path} reason={issue.reason} />)}
    {(!hideEmpty || instructions.length > 0) && <ResourcePreviewSection title={t('newProject.categories.instruction').toUpperCase()}>
      {instructions.map((resource) => <ReadonlyResource key={resource.id} resource={updated[resource.id] ?? resource} showStatus={nativeInstructions} onEdit={editorServices && resource.path ? () => setEditing({ resource, target: { agentId: scope.agentId, scope: scope.scope, path: scope.projectPath, filePath: resource.path! } }) : undefined} />)}
    </ResourcePreviewSection>}
    {(!hideEmpty || skills.length > 0 || discovered('skill').length > 0 || issues('skill').length > 0) && <ResourcePreviewSection title={t('newProject.categories.skill').toUpperCase()}>
      {skills.length > 0 && <div className="project-preview-resource__metrics-header project-preview-resource__metrics-header--skill">
        <span /><span className="project-preview-resource__symlink"><SkillModeHint /></span>
        <span className="project-preview-resource__size-header"><HoverInfo content={t('newProject.skillMetrics.sizeHint')}><span>{t('newProject.skillMetrics.size')}</span></HoverInfo></span>
        <HoverInfo direction="left" content={t('newProject.skillMetrics.preloadHint')}><span>{t('newProject.skillMetrics.preload')}</span></HoverInfo>
      </div>}
      {skills.map((resource) => <ReadonlyResource key={resource.id} resource={updated[resource.id] ?? resource} showStatus={nativeInstructions} onEdit={editorServices && resource.path ? () => setEditing({ resource, target: { agentId: scope.agentId, scope: scope.scope, path: scope.projectPath, filePath: resource.path! } }) : undefined} />)}
      {extra('skill')}
    </ResourcePreviewSection>}
    {(pluginContent !== undefined || !hideEmpty || (pluginControls ? pluginControls.plugins.length : plugins.length) > 0) && <ResourcePreviewSection title={t('newProject.categories.plugin').toUpperCase()}>
      {pluginContent ?? (pluginControls ? pluginControls.plugins.map(plugin => <div className="project-preview-resource projects-overview-resource projects-overview-plugin" key={plugin.identifier}>
        <span className="project-preview-resource__name"><ResourcePreview showStatus item={{ ...nativePluginPreview(plugin, catalogResources), status: [[t('projects.management'), plugin.managed === undefined ? undefined : plugin.managed ? t('projects.managed') : t('projects.unmanaged')], [t('projects.configurationPath'), plugin.filePath]] }} />{showLockIndicators && plugin.managed !== undefined && <ResourceLockIndicator hasProjectLock={hasProjectLock} locked={plugin.managed} />}</span>
        <Switch label={t('userPlugins.enable', { name: plugin.name })} checked={plugin.enabled === true} disabled={pluginControls.busy || plugin.enabled === null} onCheckedChange={enabled => pluginControls.onToggle(plugin, enabled)} />
      </div>) : plugins.map((resource) => <ReadonlyResource key={resource.id} resource={updated[resource.id] ?? resource} showStatus={nativeInstructions} onEdit={editorServices && resource.path ? () => setEditing({ resource, target: { agentId: scope.agentId, scope: scope.scope, path: scope.projectPath, filePath: resource.path! } }) : undefined} />))}
    </ResourcePreviewSection>}
    {(!hideEmpty || mcps.length > 0 || discovered('mcp').length > 0 || issues('mcp').length > 0) && <ResourcePreviewSection title={t('newProject.categories.mcp').toUpperCase()}>
      {mcps.map((resource) => <ReadonlyResource key={resource.id} resource={updated[resource.id] ?? resource} showStatus={nativeInstructions} onEdit={editorServices && resource.path ? () => setEditing({ resource, target: { agentId: scope.agentId, scope: scope.scope, path: scope.projectPath, filePath: resource.path! } }) : undefined} />)}
      {extra('mcp')}
    </ResourcePreviewSection>}
  </div>
}

function ReadonlyResource({ resource, showStatus, onEdit }: { resource: LibraryResource; showStatus: boolean; onEdit?: () => void }) {
  const { i18n, t } = useTranslation()
  const metrics = resource.kind === 'skill' ? resource.skillMetrics : undefined
  return <div className="project-preview-resource projects-overview-resource">
    <span className="project-preview-resource__name"><ResourcePreview showStatus={showStatus} item={{ ...libraryPreview(resource), status: [...(libraryPreview(resource).status ?? []), [t('projects.management'), resource.kind === 'instruction' ? undefined : t('projects.managed')]] }} />{resource.instructionFile && <IconButton className="overview-instruction-edit" iconSrc={editIcon} disabled={!onEdit} onClick={onEdit} label={t('projects.editResource', { name: resource.name })} />}{resource.modified && <span className="configuration-modified"> ({t('projects.modified')})</span>}</span>
    {resource.kind === 'instruction' && <span className="project-preview-resource__tokens">{resource.instructionFile?.empty ? t('projects.emptyInstruction') : `≈ ${formatNumber(resource.estimatedTokens, i18n.language)} ${t('newProject.tokens')}`}</span>}
    {resource.kind === 'skill' && <span className="project-preview-resource__symlink">{resource.skillMode === 'symlink' ? <img className="project-preview-resource__symlink-check" src={checkIcon} alt={`${t('newProject.symlink')}: ${resource.name}`} /> : <span className="project-preview-resource__symlink-placeholder">-</span>}</span>}
    {metrics && <><span className="project-preview-resource__size">{resource.skillMode === 'symlink' ? '-' : formatFileSize(metrics.skillTotalBytes)}</span><span className="project-preview-resource__preload">≈ {formatNumber(estimateTokensFromBytes(metrics.preloadBytes), i18n.language)} {t('newProject.tokens')}</span></>}
  </div>
}

function ImportFailure({ name, reason }: { name?: string; reason: string }) {
  const { t } = useTranslation()
  return <span className="project-import-failure">{name && <span>{name} </span>}<HoverInfo content={t(`projectImport.${reason}`, { defaultValue: t('projectImport.failedWithReason', { reason }) })}><span className="project-import-status is-failed">{t('projectImport.failed')}</span></HoverInfo></span>
}
