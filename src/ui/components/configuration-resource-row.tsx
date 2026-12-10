import { formatPath } from '../format-path'
import { EmptyValue } from './empty-value'
import { ResourceStatusLabel } from './resource-status-label'
import { ResourceLinkIndicator } from './resource-link-indicator'
import { nativeResourcePresentation } from '../../application/configuration-resources'
import type { ExistingProjectResource } from '../../contracts/project-existing'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { LibraryResource } from '../../contracts/library'
import type { SkillWriteMode } from '../../contracts/project-write'
import { libraryPreview } from '../../application/resource-preview'
import { EditResourcePreview, OverviewResourcePreview } from './resource-preview-card'
import { ResourceLockIndicator } from './resource-lock-indicator'
import { ReversibleRemove } from './reversible-remove'
import { HoverInfo } from './hover-info'
import { Checkbox } from './form-controls'
import { IconButton } from './icon-button'
import { SkillModeHint } from './skill-mode-hint'
import { formatFileSize } from '../formatters/file-size'
import { formatNumber } from '../formatters/locale'
import { estimateTokensFromBytes } from '../../domain/token-estimate'
const editIcon = new URL('../../../asset/square-pen.svg', import.meta.url).href

export function SkillMetricsHeader({ overview = false }: { overview?: boolean }) {
  const { t } = useTranslation()
  return <div className="project-preview-resource__metrics-header project-preview-resource__metrics-header--skill">
    <span /><span className="project-preview-resource__symlink"><SkillModeHint>{overview ? <span>{t('resourceMode.label')}</span> : undefined}</SkillModeHint></span>
    <span className="project-preview-resource__size-header"><HoverInfo content={t('newProject.skillMetrics.sizeHint')}><span>{t('newProject.skillMetrics.size')}</span></HoverInfo></span>
    <HoverInfo direction="left" content={t('newProject.skillMetrics.preloadHint')}><span>{t('newProject.skillMetrics.preload')}</span></HoverInfo>
  </div>
}
export function ResourceStatus({ status, kind }: { status: string; kind: LibraryResource['kind'] }) {
  const { t } = useTranslation()
  const normalized = status === 'Existing' ? 'existing' : status === 'New' ? 'new' : status === 'Modified' ? 'modified' : status === 'Not in Library' ? 'notInLibrary' : status
  const label = <ResourceStatusLabel className={`instruction-origin${normalized === 'notInLibrary' ? ' is-not-in-library' : ''}`} label={t(`newProject.${normalized}`, { defaultValue: status })} />
  const hint = normalized === 'existing' ? kind === 'plugin' ? t('newProject.statusHints.existingPlugin') : t('newProject.statusHints.existing')
    : normalized === 'modified' ? t('newProject.statusHints.modified')
      : normalized === 'notInLibrary' ? t('newProject.statusHints.notInLibrary') : undefined
  return hint ? <HoverInfo content={hint}>{label}</HoverInfo> : label
}

export function PreviewResource({ status, operationHint, removed = false, reversible = false, skillHintAnchor, skillModeDisabled = false, resource, onRemove, disabled, onSkillModeChange, showPath = true }: { status?: string; operationHint?: string; skillModeDisabled?: boolean; removed?: boolean; reversible?: boolean; skillHintAnchor?: RefObject<HTMLElement | null>; onSkillModeChange?: (mode: SkillWriteMode) => void; resource: LibraryResource; onRemove: () => void; disabled: boolean; showPath?: boolean }) {
  const { t, i18n } = useTranslation()
  const metrics = resource.kind === 'skill' ? resource.skillMetrics : undefined
  return <div className={`project-preview-resource${removed ? ' is-removed' : ''}`}>
    {reversible ? <ReversibleRemove name={resource.name} removed={removed} onToggle={onRemove} disabled={disabled}><EditResourcePreview item={libraryPreview(resource)} /><ResourceLinkIndicator target={resource.previewTarget} unlink={resource.kind === 'skill' && resource.skillMode === 'copy'} />{(status || resource.modified) && <ResourceStatus status={status ?? 'Modified'} kind={resource.kind} />}</ReversibleRemove> : <><button disabled={disabled} className="reversible-remove__button" type="button" onClick={onRemove} aria-label={t('newProject.remove', { name: resource.name })}></button>
    <span className="project-preview-resource__name" ><EditResourcePreview item={libraryPreview(resource)} /><ResourceLinkIndicator target={resource.previewTarget} unlink={resource.kind === 'skill' && resource.skillMode === 'copy'} />{(status || resource.modified) && <ResourceStatus status={status ?? 'Modified'} kind={resource.kind} />}</span></>}
    {operationHint && <span className="project-plugin-target">{operationHint}</span>}
    {showPath && <span className="project-preview-resource__path" title={formatPath(resource.path)}>{formatPath(resource.path)}</span>}
    {resource.kind === 'instruction' && <span className="project-preview-resource__tokens">≈ {resource.estimatedTokens} {t('newProject.tokens')}</span>}
    {resource.kind === 'skill' && <span className="project-preview-resource__symlink">{!resource.modified && <SkillModeHint anchorRef={skillHintAnchor}><Checkbox className="form-checkbox--symlink" aria-label={`${t('newProject.symlink')}: ${resource.name}`} checked={resource.skillMode === 'symlink'} disabled={disabled || removed || skillModeDisabled} onChange={event => onSkillModeChange?.(event.currentTarget.checked ? 'symlink' : 'copy')} /></SkillModeHint>}</span>}
    {metrics && <><span className="project-preview-resource__size">{resource.skillMode === 'symlink' ? <EmptyValue /> : formatFileSize(metrics.skillTotalBytes)}</span><span className="project-preview-resource__preload">≈ {formatNumber(estimateTokensFromBytes(metrics.preloadBytes), i18n.language)} {t('newProject.tokens')}</span></>}
  </div>
}
export function ReadonlyResource({ resource, showStatus, onEdit, managed, hasLock = true }: { resource: LibraryResource; showStatus: boolean; onEdit?: () => void; managed?: boolean; hasLock?: boolean }) {
  const protectedResource = resource.access === 'readOnly'
  const Preview = showStatus ? OverviewResourcePreview : EditResourcePreview
  managed ??= resource.discovery?.managed
  const { i18n, t } = useTranslation()
  const metrics = resource.kind === 'skill' ? resource.skillDisplayMetrics ?? resource.skillMetrics : undefined
  return <div className={`project-preview-resource projects-overview-resource${protectedResource ? ' is-read-only' : ''}`}>
    <span className="project-preview-resource__name"><Preview item={libraryPreview(resource)} /><ResourceLinkIndicator target={resource.previewTarget} />{(resource.instructionFile || resource.kind === 'mcp' && !protectedResource && onEdit) && <IconButton className="overview-icon overview-instruction-edit" iconSrc={editIcon} disabled={!onEdit} onClick={onEdit} label={t('projects.editResource', { name: resource.name })} />}{protectedResource && <ResourceStatusLabel className="resource-read-only-label" label="Read-only" />}{!protectedResource && managed !== undefined && <ResourceLockIndicator locked={managed} hasProjectLock={hasLock} />}{!protectedResource && !resource.modified && resource.discovery && !resource.discovery.managed && <ResourceStatus status={resource.discovery.status} kind={resource.kind} />}{!protectedResource && resource.modified && <ResourceStatus status="modified" kind={resource.kind} />}</span>
    {resource.kind === 'instruction' && <span className="project-preview-resource__tokens">{resource.instructionFile?.empty ? t('projects.emptyInstruction') : `≈ ${formatNumber(resource.estimatedTokens, i18n.language)} ${t('newProject.tokens')}`}</span>}
    {resource.kind === 'skill' && <span className="project-preview-resource__symlink">{t(resource.skillMode === 'symlink' ? 'resourceMode.link' : 'resourceMode.copy')}</span>}
    {resource.kind === 'skill' && <><span className="project-preview-resource__size">{resource.skillMode === 'symlink' || metrics?.skillTotalBytes === undefined ? <EmptyValue /> : formatFileSize(metrics.skillTotalBytes)}</span><span className="project-preview-resource__preload">{metrics ? `≈ ${formatNumber(estimateTokensFromBytes(metrics.preloadBytes), i18n.language)} ${t('newProject.tokens')}` : <EmptyValue />}</span></>}
  </div>
}


export function NativeResourceRow({ resource, mode, disabled, onRemove, onModeChange, skillHintAnchor }: { resource: ExistingProjectResource; mode?: SkillWriteMode; disabled: boolean; onRemove: () => void; onModeChange: (mode: SkillWriteMode) => void; skillHintAnchor?: RefObject<HTMLElement | null> }) {
  const { t, i18n } = useTranslation()
  const state = nativeResourcePresentation(resource, mode)
  return <div className={`project-preview-resource${resource.action === 'remove' ? ' is-removed' : ''}`}>
    <ReversibleRemove name={resource.name} removed={resource.action === 'remove'} disabled={disabled} onToggle={onRemove}><EditResourcePreview item={{ name: resource.name, kind: resource.kind, path: resource.path, metrics: resource.skillMetrics, revision: resource.expectedHash, source: { path: resource.path, resourceId: resource.resourceId, native: true } }} /><ResourceLinkIndicator target={resource.target} unlink={resource.kind === 'skill' && resource.symlink && state.mode === 'copy'} /><ResourceStatus status={resource.status} kind={resource.kind} /></ReversibleRemove>
    {state.linkOnApply && <span className="project-plugin-target">{t('newProject.linkToLibraryOnApply')}</span>}
    {resource.kind === 'skill' && <><span className="project-preview-resource__symlink"><SkillModeHint anchorRef={skillHintAnchor}><Checkbox className="form-checkbox--symlink" aria-label={`${t('newProject.symlink')}: ${resource.name}`} checked={state.mode === 'symlink'} disabled={disabled || state.modeDisabled} onChange={event => onModeChange(event.currentTarget.checked ? 'symlink' : 'copy')} /></SkillModeHint></span><span className="project-preview-resource__size">{resource.skillMetrics && state.mode !== 'symlink' ? formatFileSize(resource.skillMetrics.skillTotalBytes) : <EmptyValue />}</span><span className="project-preview-resource__preload">{resource.skillMetrics ? `≈ ${formatNumber(estimateTokensFromBytes(resource.skillMetrics.preloadBytes), i18n.language)} ${t('newProject.tokens')}` : <EmptyValue />}</span></>}
  </div>
}
