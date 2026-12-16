import { AgentApiOverview } from '../agents/agent-api-overview'
import { PresetReadonlyDialog } from './preset-readonly-dialog'
import { presetSupportsAgent } from '../../../domain/preset-scope'
import { ManagedResources } from '../../components/configuration-overview'
import { ResourcePreviewScopeContext } from '../../components/resource-preview-card'
import type { AutoImportView } from '../../../contracts/project-auto-import'
import type { StatusToastIcon, StatusToastVariant } from '../../components/status-toast'
import type { ProjectPlugin } from '../../../contracts/project-plugin'
import { DottedDivider } from '../../components/dotted-divider'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectListItem } from '../../../contracts/project-discovery'
import type { ProjectLibraryServices } from '../../../application/project-library'
import { loadProjectOverview, refreshProjectResources, type ProjectOverviewData } from '../../../application/project-overview'
import { presetReferences, type PreparedPreset } from '../../../application/preset-workflow'
import { ProjectWriteControls } from './project-write-controls'
import { Button } from '../../components/button'
import { Select } from '../../components/form-controls'

const plusIcon = new URL('../../../../asset/plus.svg', import.meta.url).href

type OverviewState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: ProjectOverviewData }

export function ProjectOverview(props: Parameters<typeof ProjectOverviewContent>[0]) {
  return <ResourcePreviewScopeContext.Provider value={{ agentId: props.project.agentId, scope: 'project', projectPath: props.project.path ?? '', revision: String(props.importRound ?? 0) }}><ProjectOverviewContent {...props} /></ResourcePreviewScopeContext.Provider>
}

function ProjectOverviewContent({ apiSettings, apiKeyImport, agent, autoImportEnabled = false, importRound = 0, project, services, onCustomConfig, onSaved, onNotice }: {
  apiSettings?: import('../../../application/agent-api-settings').AgentApiSettingsServices
  apiKeyImport?: import('../../../application/api-key-import').ApiKeyImportServices
  agent?: { name: string; logo: string }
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

  const importedKey = importView?.rows.filter(row => row.status === 'added').map(row => row.resourceId).sort().join(',') ?? ''
  const savedCallback = useRef(onSaved)
  savedCallback.current = onSaved
  const [pluginBusy, setPluginBusy] = useState(false)
  const pluginSaving = useRef(false)
  const generation = useRef(0)
  const saveSequence = useRef(0)
  const onMcpSaved = async () => {
    const page = generation.current
    const save = ++saveSequence.current
    const current = () => page === generation.current && save === saveSequence.current
    try {
      const result = await refreshProjectResources(project, services)
      if (!current()) return
      if (!result.ok) { onNotice(t('projects.failed'), 'error'); return }
      setState(previous => previous.status === 'ready' ? { ...previous, data: {
        ...previous.data, resources: result.value.resources, modifiedResources: result.value.modifiedResources,
      } } : previous)
    } catch { if (current()) onNotice(t('projects.failed'), 'error') }
  }
  const [readonlyPreset, setReadonlyPreset] = useState<PreparedPreset | null>(null)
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
      if (result.ok && result.value.managedChanged) savedCallback.current()
    }).catch(() => { if (active) setState({ status: 'error' }) })
    return () => { active = false; if (generation.current === currentGeneration) generation.current++ }
  }, [project, services, importedKey, importRound])

  const presets = useMemo(() => state.status === 'ready'
    ? state.data.catalog.resources.filter((resource) => !resource.archivedAt && resource.kind === 'preset' && resource.preset && presetSupportsAgent(resource.preset, project.agentId))
    : [], [project.agentId, state])
  const fastPresetReferences = presetReferences(fastPreset?.selection ?? [])
  const chooseFastPreset = async (presetId: string) => {
    if (!presetId) { setFastPreset(null); return }
    setFastPresetBusy(true)
    try {
      const result = await services.preparePreset(presetId, project.agentId)
      if (result.ok) { if (result.value.skippedReadonly?.length) setReadonlyPreset(result.value); else setFastPreset(result.value) }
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
      if (!result.ok) { onNotice(t('projects.failed'), 'error'); return }
      const refreshed = await services.loadProjectPlugins(project.path, project.agentId)
      if (generation.current !== currentGeneration) return
      if (refreshed.ok && refreshed.value.find(item => item.identifier === plugin.identifier)?.enabled === enabled) {
        setState(current => current.status === 'ready' ? { ...current, data: { ...current.data, plugins: refreshed.value } } : current)
        onNotice(t(enabled ? 'projects.pluginEnabled' : 'projects.pluginDisabled', { name: plugin.name }), enabled ? 'success' : 'error', enabled ? 'success' : 'ban')
      }
      else onNotice(t('projects.failed'))
    } catch { if (generation.current === currentGeneration) onNotice(t('projects.failed')) }
    finally { pluginSaving.current = false; setPluginBusy(false) }
  }
  const pluginControls = state.status === 'ready' && services.loadProjectPlugins ? { plugins: state.data.plugins ?? [], busy: pluginBusy, onToggle: togglePlugin,
    onBusyChange: (busy: boolean) => { pluginSaving.current = busy; setPluginBusy(busy) },
    onChange: async () => {
      const currentGeneration = generation.current
      const result = await services.loadProjectPlugins!(project.path!, project.agentId)
      if (generation.current !== currentGeneration) return
      if (result.ok) setState(current => current.status === 'ready' ? { ...current, data: { ...current.data, plugins: result.value } } : current)
      else throw result.error
    } } : undefined

  if (project.pathStatus && project.pathStatus !== 'available') return <p className="projects-overview-message">{t(`projects.pathErrors.${project.pathStatus}`)}</p>
  if (project.isHomeDirectory) return <div className="projects-overview-unmanaged">
    <DottedDivider className="projects-overview-divider" />
    <div className="projects-overview-inherit">
      <p><span aria-hidden="true" className="projects-overview-inherit__icon" />{t('projects.inheritUserScope', { agentName: t(`initialization.agents.${project.agentId}`) })}</p>
    </div>
  </div>
  if (state.status === 'loading') return <p className="projects-overview-message">{t('projects.loading')}</p>
  if (state.status === 'error') return <><p className="projects-overview-message">{t('projects.failed')}</p><ManagedResources onMcpSaved={onMcpSaved} showLockIndicators hasProjectLock={Boolean(project.managed)} resources={[]} autoImports={importView} hideEmpty /></>
  const apiSection = project.path && agent && apiSettings?.supportsProject(project.agentId) ? <AgentApiOverview key={`${project.agentId}:${project.path}:${importRound}`} projectPath={project.path} agentId={project.agentId} agent={agent} services={apiSettings} apiKeyImport={apiKeyImport} /> : null
  if (project.managed) return <>{apiSection}<ManagedResources onMcpSaved={onMcpSaved} showLockIndicators hasProjectLock={Boolean(project.managed)} autoImports={importView} modifiedResources={state.data.modifiedResources} catalogResources={state.data.catalog.resources} pluginControls={pluginControls} resources={state.data.resources} nativeInstructions /></>

  return <div className="projects-overview-unmanaged">
    {apiSection}
    <DottedDivider className="projects-overview-divider" />
    <div className="projects-overview-unmanaged__sections">
      {readonlyPreset && <PresetReadonlyDialog prepared={readonlyPreset} remove={services.removeReadonlyPresetReferences} onDone={prepared => { setReadonlyPreset(null); if (prepared.selection.length) setFastPreset(prepared) }} />}
      <div className="projects-overview-create">
        <div className="projects-overview-fast-preset">
          <span>{t('projects.fastPreset')}</span>
          <Select className={!fastPreset ? 'is-placeholder' : undefined} label={t('projects.fastPreset')} disabled={!presets.length || fastPresetBusy} onChange={(value) => void chooseFastPreset(value)} options={[{ value: '', label: t('projects.choosePreset') }, ...presets.map((preset) => ({ value: preset.id, label: preset.name }))]} value={fastPreset?.resource.id ?? ''} />
          <ProjectWriteControls
            agentId={project.agentId}
            changeConfig
            disabled={fastPresetBusy || !fastPreset || !fastPresetReferences.ok}
            gitIgnoreMode={null}
            onBusyChange={() => undefined}
            onSaved={() => { services.discovery?.invalidate(project.path!, project.agentId); services.modifiedCache?.invalidate(project.path!, project.agentId); onSaved() }}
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
    <ManagedResources onMcpSaved={onMcpSaved} showLockIndicators hasProjectLock={Boolean(project.managed)} autoImports={importView} modifiedResources={state.data.modifiedResources} catalogResources={state.data.catalog.resources} pluginControls={pluginControls} resources={state.data.resources} nativeInstructions hideEmpty />
  </div>
}


export { ManagedResources } from '../../components/configuration-overview'
