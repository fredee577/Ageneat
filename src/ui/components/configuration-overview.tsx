import { useAgentResources } from '../hooks/use-agent-ui'
import { PluginPackage, PluginPackageList } from './plugin-package'
import { PluginResourceType } from './plugin-resource-type'
import { formatPath } from '../format-path'
import { ResourceStatusLabel } from './resource-status-label'
import { ResourceLinkIndicator } from './resource-link-indicator'
import { useContext, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NativeInstructionTarget } from '../../contracts/instruction-overview'
import type { AutoImportView } from '../../contracts/project-auto-import'
import type { ProjectPlugin } from '../../contracts/project-plugin'
import type { LibraryResource } from '../../contracts/library'
import { nativePluginPreview } from '../../application/resource-preview'
import { estimateTokensFromBytes } from '../../domain/token-estimate'
import { ReadonlyResource, SkillMetricsHeader } from './configuration-resource-row'
import { NativeInstructionContext, NativeInstructionDialog } from './native-instruction-dialog'
import { OverviewResourcePreview, ResourcePreviewScopeContext } from './resource-preview-card'
import { ResourceLockIndicator } from './resource-lock-indicator'
import { Switch } from './switch'
import { ResourcePreviewSection } from './resource-preview-section'
import { IconButton } from './icon-button'
import { HoverInfo } from './hover-info'

export function ManagedResources({ onInstructionSaved, modifiedResources = [], catalogResources = [], hasProjectLock = false, showLockIndicators = false, autoImports, pluginContent, pluginControls, resources, hideEmpty = false, nativeInstructions = false }: { modifiedResources?: readonly LibraryResource[]; onInstructionSaved?: (resource: LibraryResource) => void; catalogResources?: readonly LibraryResource[]; hasProjectLock?: boolean; showLockIndicators?: boolean; autoImports?: AutoImportView; pluginContent?: import('react').ReactNode; pluginControls?: { plugins: ProjectPlugin[]; busy: boolean; onBusyChange?: (busy: boolean) => void; onChange?: () => Promise<void>; onToggle: (plugin: ProjectPlugin, enabled: boolean) => void }; resources: readonly LibraryResource[]; hideEmpty?: boolean; nativeInstructions?: boolean }) {
  const { t } = useTranslation()
  const editorServices = useContext(NativeInstructionContext)
  const scope = useContext(ResourcePreviewScopeContext)
  const capability = useAgentResources(scope.agentId, scope.scope)
  const [editing, setEditing] = useState<{ target: NativeInstructionTarget; resource: LibraryResource } | null>(null)
  const mcpEditor = useMemo(() => editing?.resource.kind === 'mcp' ? editorServices?.mcp?.(editing.resource.name) : undefined, [editing, editorServices])
  const [updated, setUpdated] = useState<Record<string, LibraryResource>>({})

  const instructions = resources.filter((resource) => resource.kind === 'instruction' && (!nativeInstructions || resource.instructionFile))
  const skills = resources.filter((resource) => resource.kind === 'skill')
  const plugins = resources.filter((resource) => resource.kind === 'plugin')
  const mcps = resources.filter((resource) => resource.kind === 'mcp')
  const discovered = (kind: 'skill' | 'mcp') => autoImports?.rows.filter(row => row.kind === kind && ![...resources, ...modifiedResources].some(resource => resource.id === row.resourceId)) ?? []
  const issues = (kind: string) => autoImports?.issues.filter(issue => issue.kind === kind) ?? []
  const editMcp = (resource: LibraryResource) => editorServices?.mcp && (resource.previewPath ?? resource.path) && resource.access !== 'readOnly' ? () => setEditing({ resource, target: { agentId: scope.agentId, scope: scope.scope, path: scope.projectPath, filePath: (resource.previewPath ?? resource.path)! } }) : undefined
  const extra = (kind: 'skill' | 'mcp') => <>
    {modifiedResources.filter(resource => resource.kind === kind && !resources.some(item => item.id === resource.id)).map(resource => <ReadonlyResource key={resource.id} resource={updated[resource.id] ?? resource} onEdit={resource.kind === 'mcp' ? editMcp(resource) : undefined} showStatus managed={false} hasLock={hasProjectLock} />)}
    {issues(kind).map((issue, index) => <ImportFailure key={`${issue.path}:${index}`} name={formatPath(issue.path)} reason={issue.reason} />)}
    {discovered(kind).map((row, index) => <div className="project-preview-resource projects-overview-resource" key={`${row.resourceId}:${index}`}><span className="project-preview-resource__name"><OverviewResourcePreview item={{ name: row.name, kind: row.kind, path: row.path, source: { path: row.path, resourceId: row.resourceId, native: true }, status: { path: row.path } }} /><ResourceLinkIndicator target={row.directTarget} />{row.kind === 'mcp' && editorServices?.mcp && <IconButton className="overview-icon overview-instruction-edit" iconSrc={new URL('../../../asset/square-pen.svg', import.meta.url).href} label={t('projects.editResource', { name: row.name })} onClick={editMcp({ id: row.resourceId, kind: 'mcp', name: row.name, path: row.path, description: '', tags: [], estimatedTokens: 0 })} />}{showLockIndicators && <ResourceLockIndicator hasProjectLock={hasProjectLock} locked={false} />}</span>{row.status === 'failed' ? <ImportFailure reason={row.error ?? 'writeFailed'} /> : row.status && <ResourceStatusLabel className={`project-import-status is-${row.status}`} label={row.status === 'added' ? t('projects.addedToLibrary') : row.status === 'importing' ? t('projects.importing') : t('newProject.notInLibrary')} />}</div>)}
  </>
  return <div className="projects-overview-resources">
    {editing && <NativeInstructionDialog editorServices={mcpEditor} language={mcpEditor ? 'json' : 'markdown'} title={mcpEditor ? editing.resource.name : undefined} target={editing.target} onClose={() => setEditing(null)} onSaved={(body, filePath) => {
      if (editing.resource.kind === 'mcp') {
        const resource = { ...editing.resource, modified: true }
        setUpdated(current => ({ ...current, [resource.id]: resource })); onInstructionSaved?.(resource); return
      }
      const resource = { ...editing.resource, ...(filePath ? { path: filePath, name: filePath.split(/[\\/]/).at(-1)! } : {}), body, estimatedTokens: body.trim() ? estimateTokensFromBytes(new TextEncoder().encode(body).length) : 0, instructionFile: { empty: !body.trim() } }
      setUpdated(current => ({ ...current, [resource.id]: resource })); onInstructionSaved?.(resource)
    }} />}
    {autoImports?.issues.filter(issue => issue.kind === 'project' || issue.kind === 'library').map((issue, index) => <ImportFailure key={index} name={formatPath(issue.path)} reason={issue.reason} />)}
    {capability('instruction') && (!hideEmpty || instructions.length > 0) && <ResourcePreviewSection title={t('newProject.categories.instruction').toUpperCase()}>
      {instructions.map((resource) => <ReadonlyResource key={resource.id} resource={updated[resource.id] ?? resource} hasLock={hasProjectLock} showStatus={nativeInstructions} onEdit={editorServices && resource.path ? () => setEditing({ resource: updated[resource.id] ?? resource, target: { agentId: scope.agentId, scope: scope.scope, path: scope.projectPath, filePath: (updated[resource.id] ?? resource).path! } }) : undefined} />)}
    </ResourcePreviewSection>}
    {capability('skill') && (!hideEmpty || skills.length > 0 || modifiedResources.some(resource => resource.kind === 'skill') || discovered('skill').length > 0 || issues('skill').length > 0) && <ResourcePreviewSection title={t('newProject.categories.skill').toUpperCase()}>
      {skills.length > 0 && <SkillMetricsHeader overview />}
      {skills.map((resource) => <ReadonlyResource key={resource.id} resource={updated[resource.id] ?? resource} hasLock={hasProjectLock} showStatus={nativeInstructions} onEdit={editorServices && resource.path ? () => setEditing({ resource, target: { agentId: scope.agentId, scope: scope.scope, path: scope.projectPath, filePath: resource.path! } }) : undefined} />)}
      {extra('skill')}
    </ResourcePreviewSection>}
    {capability('plugin') && (pluginContent !== undefined || !hideEmpty || (pluginControls ? pluginControls.plugins.length : plugins.length) > 0) && <ResourcePreviewSection title={t('newProject.categories.plugin').toUpperCase()}>
      {pluginContent ?? (pluginControls ? <PluginPackageList>{pluginControls.plugins.map(plugin => <PluginPackage key={plugin.identifier} plugin={plugin} busy={pluginControls.busy} onBusyChange={pluginControls.onBusyChange} onChange={pluginControls.onChange}>{(expand, enabled, togglePackage, loading) => <div className="project-preview-resource projects-overview-resource projects-overview-plugin" key={plugin.identifier}>
        <span className="project-preview-resource__name">{expand}<OverviewResourcePreview item={nativePluginPreview(plugin, catalogResources)} /><PluginResourceType type={plugin.resourceType} />{showLockIndicators && plugin.managed !== undefined && <ResourceLockIndicator hasProjectLock={hasProjectLock} locked={plugin.managed} />}</span>
        <Switch label={t('userPlugins.enable', { name: plugin.name })} checked={enabled} disabled={pluginControls.busy || loading || plugin.enabled === null} onCheckedChange={enabled => togglePackage ? togglePackage(enabled) : pluginControls.onToggle(plugin, enabled)} />
      </div>}</PluginPackage>)}</PluginPackageList> : plugins.map((resource) => <ReadonlyResource key={resource.id} resource={updated[resource.id] ?? resource} hasLock={hasProjectLock} showStatus={nativeInstructions} onEdit={editorServices && resource.path ? () => setEditing({ resource, target: { agentId: scope.agentId, scope: scope.scope, path: scope.projectPath, filePath: resource.path! } }) : undefined} />))}
    </ResourcePreviewSection>}
    {capability('mcp') && (!hideEmpty || mcps.length > 0 || modifiedResources.some(resource => resource.kind === 'mcp') || discovered('mcp').length > 0 || issues('mcp').length > 0) && <ResourcePreviewSection title={t('newProject.categories.mcp').toUpperCase()}>
      {mcps.filter(resource => resource.access !== 'readOnly').map((resource) => <ReadonlyResource key={resource.id} resource={updated[resource.id] ?? resource} hasLock={hasProjectLock} showStatus={nativeInstructions} onEdit={editMcp(resource)} />)}
      {extra('mcp')}
      {mcps.filter(resource => resource.access === 'readOnly').map(resource => <ReadonlyResource key={resource.id} resource={resource} hasLock={hasProjectLock} showStatus={nativeInstructions} />)}
    </ResourcePreviewSection>}
  </div>
}

function ImportFailure({ name, reason }: { name?: string; reason: string }) {
  const { t } = useTranslation()
  return <span className="project-import-failure">{name && <span>{name} </span>}<HoverInfo content={t(`projectImport.${reason}`, { defaultValue: t('projectImport.failedWithReason', { reason }) })}><ResourceStatusLabel className="project-import-status is-failed" label={t('projectImport.failed')} /></HoverInfo></span>
}
