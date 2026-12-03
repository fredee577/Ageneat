import { formatPath } from '../../format-path'
import { EmptyValue } from '../../components/empty-value'
import { ExternalDomainLink } from '../../components/external-domain-link'
import { openExternalUrl } from '../../open-external-url'
import { EditableDetailField } from '../../components/editable-detail-field'
import { ResourceUsageSection } from '../../components/resource-usage-section'
import type { ResourceUsage } from '../../../contracts/resource-usage'
import type { AgentConfig } from '../../../contracts/agent-config'
import { FileTree } from '../../components/file-tree'
import { TagPicker } from '../../components/tag-picker'
import { Tag, TagAddButton } from '../../components/tag'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LibraryBrowserItem } from '../../../application/library-browser'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { LibraryFileNode, LibraryResource, LibraryTree } from '../../../contracts/library'
import type { PluginComponent } from '../../../contracts/plugin-files'
import type { AppError } from '../../../contracts/app-error'
import { estimateTokensFromBytes } from '../../../domain/token-estimate'
import { DottedDivider } from '../../components/dotted-divider'
import { OperationErrorModal } from '../../components/operation-error-modal'
import { formatNumber } from '../../formatters/locale'

export type ReadLibraryTree = (id: string, path: string) => Promise<GatewayResult<LibraryTree>>

export function DirectoryResourceDetail({ onMissing, resource, onResourceRead, usage, agentConfig, readPluginFiles, readTree, onReveal, availableTags, onSaveTags, onSaveNote }: { onMissing?: () => void; onSaveNote?: (note: string) => Promise<GatewayResult<string>>; resource: LibraryBrowserItem; onResourceRead: (resource: LibraryResource) => void; usage?: ResourceUsage; agentConfig: AgentConfig; readPluginFiles: (id: string, path: string) => Promise<GatewayResult<import('../../../contracts/plugin-files').PluginFiles | null>>; availableTags: string[]; onSaveTags: (tags: string[]) => Promise<GatewayResult<string[]>>; readTree: ReadLibraryTree; onReveal: (path: string) => Promise<GatewayResult<void>> }) {
  const { i18n, t } = useTranslation()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [savingTags, setSavingTags] = useState(false)
  const saveTags = async (tags: string[]) => {
    if (savingTags || resource.access === 'readOnly') return
    setSavingTags(true)
    try { const result = await onSaveTags(tags); if (!result.ok) setError(result.error) }
    catch { setError({ code: 'operationFailed', params: {} }) }
    finally { setSavingTags(false) }
  }
  const isPlugin = resource.kind === 'plugin'
  const [components, setComponents] = useState<PluginComponent[] | null>(null)
  const [nativePath, setNativePath] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const displayPath = isPlugin ? nativePath : resource.path
  const [freshResource, setFreshResource] = useState<LibraryResource | null>(null)
  const [nodes, setNodes] = useState<LibraryFileNode[] | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    setFreshResource(null); setNodes(null); setFailed(false); setError(null); setNativePath(null); setUnavailable(false); setComponents(null)
    if (isPlugin) {
      void readPluginFiles(resource.id, resource.path ?? '').then(result => {
        if (!active) return
        if (result.ok && result.value?.missing) { setUnavailable(true); onMissing?.() }
        else if (result.ok && result.value) { setNativePath(result.value.path); setNodes(result.value.nodes); setComponents(result.value.components ?? []) }
        else if (!result.ok) { setFailed(true); setError(result.error) }
        else setUnavailable(true)
      }).catch(() => { if (active) { setFailed(true); setError({ code: 'operationFailed', params: {} }) } })
      return () => { active = false }
    }
    void readTree(resource.id, resource.path ?? '').then(result => {
      if (!active) return
      if (result.ok) { setNodes(result.value.nodes); setFreshResource(result.value.resource); onResourceRead(result.value.resource) }
      else { setFailed(true); setError(result.error) }
    }).catch(() => { if (active) { setFailed(true); setError({ code: 'operationFailed', params: {} }) } })
    return () => { active = false }
  }, [resource.id, resource.path, readTree, readPluginFiles, isPlugin, attempt, onResourceRead])
  const origin = freshResource?.source
  const importFrom = origin?.method ? { local: 'Local', github: 'GitHub', npx: 'npx' }[origin.method] : origin?.discoveredBy ? 'Scanned' : undefined
  const repositoryUrl = origin?.method === 'github' ? origin.repository?.url ?? origin.sourceUrl : undefined
  const metrics = freshResource?.skillMetrics
  const [sizeValue, sizeUnit] = metrics ? [(metrics.skillTotalBytes / 1024).toFixed(1), 'KB'] : [<EmptyValue />, '']
  return <div className="library-skill-detail">
    {resource.kind === 'skill' && <><div className="library-skill-metrics">
      <div><span>{t('libraryDetail.preload')}</span><strong>{metrics ? formatNumber(estimateTokensFromBytes(metrics.preloadBytes), i18n.language) : <EmptyValue />}</strong><small>{t('libraryDetail.estimatedTokens')}</small></div>
      <div><span>SKILL.md</span><strong>{metrics ? formatNumber(estimateTokensFromBytes(metrics.fullLoadBytes), i18n.language) : <EmptyValue />}</strong><small>{t('libraryDetail.estimatedTokens')}</small></div>
      <div><span>{t('libraryDetail.skillSize')}</span><strong>{sizeValue}</strong><small>{sizeUnit || '\u00a0'}</small></div>
    </div>
    <DottedDivider /></>}
    <div className="library-skill-info">
      <button type="button" className="library-skill-path" title={t('libraryDetail.revealInFinder')} disabled={!displayPath} onClick={() => {
        void onReveal(displayPath!).then(result => { if (!result.ok) setError(result.error) }).catch(() => setError({ code: 'operationFailed', params: {} }))
      }}><img src="/asset/folder-open.svg" alt="" /><span>{(displayPath == null ? null : formatPath(displayPath)) ?? (failed ? t('libraryDetail.unableToLoadFiles') : unavailable ? t('libraryDetail.pluginDirectoryUnavailable') : t('libraryDetail.locatingPlugin'))}</span></button>
      <dl className="library-detail-fields"><dt className="library-detail-label">{t('libraryDetail.name')}</dt><dd>{resource.name}</dd><dt className="library-detail-label library-detail-fields__multiline">{t('libraryDetail.description')}</dt><dd className="library-detail-fields__multiline">{(isPlugin ? resource.description : freshResource?.description) || <EmptyValue />}</dd><dt className="library-detail-label">{t('libraryDetail.tags')}</dt><dd className="library-skill-tags">{resource.tags.map(tag => <Tag key={tag} label={tag} selected variant="outline" disabled={savingTags || resource.access === 'readOnly'} removeLabel={t('libraryDetail.removeTag', { tag })} onRemove={() => void saveTags(resource.tags.filter(value => value !== tag))} />)}<TagAddButton label={t('libraryDetail.chooseTags')} disabled={savingTags || resource.access === 'readOnly'} onClick={() => setPickerOpen(true)} /></dd>{resource.kind === 'skill' && <EditableDetailField className="library-skill-note" label={t('libraryPage.note')} editLabel={t('apiKeyImport.editNote')} value={resource.note ?? ''} update={resource.access !== 'readOnly' ? onSaveNote : undefined} />}
      {importFrom && <>
        <dt className="library-detail-label">{t('libraryDetail.source')}</dt><dd>{importFrom}</dd>
        {repositoryUrl && <>
          <dt className="library-detail-label">{t('libraryDetail.sourceLocation')}</dt>
          <dd><ExternalDomainLink url={repositoryUrl} label={repositoryUrl} onOpen={url => { void openExternalUrl(url) }} />{origin?.repository?.commitSha && <> (<span title={origin.repository.commitSha}>{origin.repository.commitSha.slice(0, 8)}</span>)</>}</dd>
        </>}
      </>}
      </dl>
      {resource.kind === 'skill' || resource.kind === 'plugin' ? <><DottedDivider className="library-skill-usage-divider" />
        <div className="library-skill-usage"><ResourceUsageSection resourceId={resource.id} usage={usage} agentConfig={agentConfig} /></div>
        <DottedDivider className="library-skill-usage-divider" /></> : <ResourceUsageSection resourceId={resource.id} usage={usage} agentConfig={agentConfig} />}
      {isPlugin && <section className="library-plugin-components" aria-label={t('libraryDetail.pluginComponents')}>
        <div className="library-detail-label library-plugin-components-title">{t('libraryDetail.component')} :</div>
        <div className="library-plugin-components-list">{components === null ? <span>{unavailable || failed ? t('libraryDetail.unavailable') : t('libraryDetail.loading')}</span> : components.length ? components.map(component => <span key={component.label}>{component.label} × {formatNumber(component.count, i18n.language)}</span>) : <span><EmptyValue /></span>}</div>
      </section>}
      <section aria-label={t('libraryDetail.resourceFiles')}>
        {unavailable ? <p role="status">{t('libraryDetail.pluginDirectoryUnavailable')} <button type="button" className="library-files-retry" onClick={() => setAttempt(value => value + 1)}>{t('libraryDetail.retry')}</button></p> : nodes ? <FileTree rootName={displayPath?.split(/[\\/]/).filter(Boolean).at(-1) ?? resource.name} nodes={nodes} /> : failed ? <p>{t('libraryDetail.unableToLoadFiles')} <button type="button" className="library-files-retry" onClick={() => setAttempt(value => value + 1)}>{t('libraryDetail.retry')}</button></p> : <p role="status">{t('libraryDetail.loadingFiles')}</p>}
      </section>
    </div>
    {pickerOpen && <TagPicker availableTags={availableTags} selectedTags={resource.tags} onApply={tags => void saveTags(tags)} onClose={() => setPickerOpen(false)} />}
    {error && <OperationErrorModal error={error} onClose={() => setError(null)} />}
  </div>
}
