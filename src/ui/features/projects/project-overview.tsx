import { useEffect, useMemo, useState } from 'react'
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

const plusIcon = new URL('../../../../asset/plus.svg', import.meta.url).href

type OverviewState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: ProjectOverviewData }

export function ProjectOverview({ project, services, onCustomConfig, onReusePreviousSetup, onSaved, onNotice }: {
  project: ProjectListItem
  services: ProjectLibraryServices
  onCustomConfig: () => void
  onReusePreviousSetup: (presetId: string) => void
  onSaved: () => void
  onNotice: (message: string) => void
}) {
  const { t } = useTranslation()
  const [state, setState] = useState<OverviewState>({ status: 'loading' })
  const [fastPreset, setFastPreset] = useState<PreparedPreset | null>(null)
  const [fastPresetBusy, setFastPresetBusy] = useState(false)

  useEffect(() => {
    let active = true
    setState({ status: 'loading' })
    setFastPreset(null)
    void loadProjectOverview(project, services).then((result) => {
      if (!active) return
      setState(result.ok ? { status: 'ready', data: result.value } : { status: 'error' })
    }).catch(() => { if (active) setState({ status: 'error' }) })
    return () => { active = false }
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

  if (state.status === 'loading') return <p className="projects-overview-message">{t('projects.loading')}</p>
  if (state.status === 'error') return <p className="projects-overview-message">{t('projects.failed')}</p>
  if (project.managed) return <ManagedResources resources={state.data.resources} />

  const previousSetupPreset = state.data.previousSetupPreset
  return <div className={`projects-overview-unmanaged${previousSetupPreset ? '' : ' projects-overview-unmanaged--single'}`}>
    <DottedDivider />
    <div className="projects-overview-unmanaged__sections">
      <div className="projects-overview-create">
        <div className="projects-overview-fast-preset">
          <span>{t('projects.fastPreset')}</span>
          <Select aria-label={t('projects.fastPreset')} disabled={!presets.length || fastPresetBusy} onChange={(event) => void chooseFastPreset(event.target.value)} value={fastPreset?.resource.id ?? ''}>
            <option value="">{t('projects.choosePreset')}</option>
            {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
          </Select>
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
        <Button className="projects-overview-custom" onClick={onCustomConfig}><img alt="" src={plusIcon} />{t('projects.newCustomConfig')}</Button>
      </div>
      {previousSetupPreset && <div className="projects-overview-previous">
        <DottedDivider />
        <div className="projects-overview-previous__content">
          <p>{t('projects.previousSetupHint')}</p>
          <Button onClick={() => onReusePreviousSetup(previousSetupPreset.id)}>{t('projects.usePreviousSetup')}</Button>
        </div>
      </div>}
    </div>
  </div>
}

function DottedDivider() {
  return <div className="projects-overview-divider" aria-hidden="true"><span className="resource-preview-section__divider" /></div>
}

function ManagedResources({ resources }: { resources: readonly LibraryResource[] }) {
  const { t } = useTranslation()
  const instructions = resources.filter((resource) => resource.kind === 'instruction')
  const skills = resources.filter((resource) => resource.kind === 'skill')
  const plugins = resources.filter((resource) => resource.kind === 'plugin')
  const mcps = resources.filter((resource) => resource.kind === 'mcp')
  return <div className="projects-overview-resources">
    <ResourcePreviewSection title={t('newProject.categories.instruction').toUpperCase()}>
      {instructions.map((resource) => <ReadonlyResource key={resource.id} resource={resource} />)}
    </ResourcePreviewSection>
    <ResourcePreviewSection title={t('newProject.categories.skill').toUpperCase()}>
      {skills.length > 0 && <div className="project-preview-resource__metrics-header" aria-hidden="true">
        <span />
        <span className="project-preview-resource__size-header"><HoverInfo content={t('newProject.skillMetrics.sizeHint')}><span>{t('newProject.skillMetrics.size')}</span></HoverInfo></span>
        <HoverInfo direction="left" content={t('newProject.skillMetrics.preloadHint')}><span>{t('newProject.skillMetrics.preload')}</span></HoverInfo>
      </div>}
      {skills.map((resource) => <ReadonlyResource key={resource.id} resource={resource} />)}
    </ResourcePreviewSection>
    <ResourcePreviewSection title={t('newProject.categories.plugin').toUpperCase()}>
      {plugins.map((resource) => <ReadonlyResource key={resource.id} resource={resource} />)}
    </ResourcePreviewSection>
    <ResourcePreviewSection title={t('newProject.categories.mcp').toUpperCase()}>
      {mcps.map((resource) => <ReadonlyResource key={resource.id} resource={resource} />)}
    </ResourcePreviewSection>
  </div>
}

function ReadonlyResource({ resource }: { resource: LibraryResource }) {
  const metrics = resource.kind === 'skill' ? resource.skillMetrics : undefined
  return <div className="project-preview-resource projects-overview-resource">
    <span className="project-preview-resource__name" title={resource.description || resource.name}>{resource.name}</span>
    {resource.kind === 'instruction' && <span className="project-preview-resource__tokens">≈ {resource.estimatedTokens.toLocaleString()} tokens</span>}
    {metrics && <><span className="project-preview-resource__size">{formatFileSize(metrics.skillTotalBytes)}</span><span className="project-preview-resource__preload">{formatFileSize(metrics.preloadBytes)} ｜ ≈ {estimateTokensFromBytes(metrics.preloadBytes).toLocaleString()} tokens</span></>}
  </div>
}
