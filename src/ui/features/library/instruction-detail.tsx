import { EmptyValue } from '../../components/empty-value'
import { estimateTokensFromBytes } from '../../../domain/token-estimate'
import { ActionDialog } from '../../components/action-dialog'
import { CloseButton } from '../../components/close-button'
import { Button } from '../../components/button'
import { EditableDetailField } from '../../components/editable-detail-field'
import { InstructionEditor } from '../../components/instruction-editor'
import { EditorSaveContext, EditorSavedContext } from '../../components/unsaved-changes-dialog'
import { ResourceUsageSection } from '../../components/resource-usage-section'
import type { ResourceUsage } from '../../../contracts/resource-usage'
import type { AgentConfig } from '../../../contracts/agent-config'
import { useContext, useLayoutEffect, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LibraryBrowserItem } from '../../../application/library-browser'
import type { InstructionServices } from '../../../application/library-instruction'
import type { InstructionDocument } from '../../../contracts/library-instruction'
import type { AppError } from '../../../contracts/app-error'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import { Tag, TagAddButton } from '../../components/tag'
import { TagPicker } from '../../components/tag-picker'
import { OperationErrorModal } from '../../components/operation-error-modal'
import { DottedDivider } from '../../components/dotted-divider'


export function InstructionDetail({ resource, usage, agentConfig, services, availableTags, onTagsSaved, onNameSaved, onNoteSaved, onReveal, onDirtyChange }: { resource: LibraryBrowserItem; usage?: ResourceUsage; agentConfig: AgentConfig; services: InstructionServices; availableTags: string[]; onTagsSaved: (tags: string[]) => void; onNameSaved?: (name: string) => void; onNoteSaved?: (note: string) => void; onReveal: (path: string) => Promise<GatewayResult<void>>; onDirtyChange: (dirty: boolean) => void }) {
  const { t } = useTranslation()
  const editorSave = useContext(EditorSaveContext)
  const notifySaved = useContext(EditorSavedContext)
  const readOnly = resource.access === 'readOnly'
  const metadataReadOnly = readOnly || resource.kind === 'mcp'
  const [document, setDocument] = useState<InstructionDocument | null>(null)
  const [body, setBody] = useState('')
  const [toolsOpen, setToolsOpen] = useState(false)
  const [toolsBusy, setToolsBusy] = useState(false)
  const [toolsError, setToolsError] = useState('')
  const [busy, setBusy] = useState(false)
  const [maximized, setMaximized] = useState(false)
  const [picker, setPicker] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const dirty = document !== null && body !== document.body
  useEffect(() => { onDirtyChange(dirty || busy); return () => onDirtyChange(false) }, [dirty, busy, onDirtyChange])
  useEffect(() => {
    let active = true
    setFailed(false)
    void services.read(resource.id, resource.path!).then(result => {
      if (!active) return
      if (result.ok) { setDocument(result.value); setBody(result.value.body) } else { setFailed(true); setError(result.error) }
    })
    return () => { active = false }
  }, [resource.id, resource.path, services, attempt])
  const fetchTools = async () => {
    if (!document || !services.fetchTools || toolsBusy || dirty) return
    setToolsBusy(true); setToolsError('')
    try { setDocument(await services.fetchTools(resource.id, resource.path!, document)) }
    catch (reason) {
      const error = reason as { code?: string; httpStatus?: number }
      const key = error.httpStatus === 403 ? 'permission' : error.code === 'authenticationFailed' || error.httpStatus === 401 ? 'authentication'
        : error.code === 'invalidConfig' ? 'invalidConfig' : error.code === 'missingEnvironmentVariable' ? 'environment' : error.code === 'saveFailed' ? 'saveFailed'
        : error.code === 'timeout' ? 'timeout'
        : ['connectionFailed', 'connectionClosed', 'processStartFailed'].includes(error.code ?? '') ? 'connection' : 'failed'
      setToolsError(t(`mcpTools.${key}`))
    } finally { setToolsBusy(false) }
  }
  const save = async (tags?: string[]) => {
    if (!document || busy || toolsBusy || resource.access === 'readOnly' || (readOnly && !tags)) return false
    setBusy(true)
    try {
    const result = await services.save({ resourceId: resource.id, path: resource.path!, expectedChecksum: document.checksum, ...(tags ? { tags } : { body }) })
    if (result.ok) { setDocument(result.value); if (!tags) { setBody(result.value.body); setMaximized(false); notifySaved() } onTagsSaved(result.value.tags) } else setError(result.error)
    return result.ok
    } catch { setError({ code: 'operationFailed', params: {} }); return false }
    finally { setBusy(false) }
  }
  const saveMetadata = async (field: 'name' | 'note', value: string): Promise<GatewayResult<string>> => {
    if (!document || busy || toolsBusy || (field === 'name' && metadataReadOnly) || (field === 'note' && readOnly && resource.kind !== 'mcp')) return { ok: false, error: { code: 'preconditionFailed', params: {} } }
    setBusy(true)
    try {
      const result = await services.save({ resourceId: resource.id, path: resource.path!, expectedChecksum: document.checksum, [field]: value })
      if (!result.ok) return result
      setDocument(result.value)
      const saved = result.value[field] ?? value.trim()
      if (field === 'name') onNameSaved?.(saved)
      else onNoteSaved?.(saved)
      return { ok: true, value: saved }
    } finally { setBusy(false) }
  }
  useLayoutEffect(() => { editorSave.current = () => save(); return () => { editorSave.current = null } })
  return <div data-custom-scrollbar={resource.kind === 'mcp' ? true : undefined} className={`library-instruction-detail${resource.kind === 'mcp' ? ' library-mcp-detail' : ''}${maximized ? ' is-editor-maximized' : ''}`}>
    <div className="library-instruction-metadata" inert={maximized || undefined} aria-hidden={maximized || undefined}><div className="library-instruction-metadata__inner">
    <button className="library-skill-path" type="button" title={t('libraryDetail.revealInFinder')} onClick={() => void onReveal(resource.path!).then(result => { if (!result.ok) setError(result.error) })}><img src="/asset/folder-open.svg" alt="" /><span>{resource.path}</span></button>
    <dl className="library-detail-fields library-api-key-detail__fields library-instruction-description">
      <EditableDetailField label={t('libraryDetail.name')} editLabel={t('apiKeyImport.editName')} errorLabel={t('libraryDetail.nameFailed')} value={document?.name ?? resource.name} maxLength={100} required update={document && !busy && !toolsBusy && !metadataReadOnly ? value => saveMetadata('name', value) : undefined} />
      <div><dt>{t('libraryDetail.tags')}</dt><dd><div className="library-skill-tags">{(document?.tags ?? resource.tags).map(tag => <Tag key={tag} label={tag} selected variant="outline" disabled={!document || busy || toolsBusy || resource.access === 'readOnly'} removeLabel={t('libraryDetail.removeTag', { tag })} onRemove={() => void save(document!.tags.filter(value => value !== tag))} />)}<TagAddButton label={t('libraryDetail.chooseTags')} disabled={!document || busy || toolsBusy || resource.access === 'readOnly'} onClick={() => setPicker(true)} /></div></dd></div>
      {resource.kind === 'mcp' && <div><dt>{t('libraryDetail.description')}</dt><dd>{resource.description}</dd></div>}
      <EditableDetailField label={t('libraryPage.note')} editLabel={t('apiKeyImport.editNote')} errorLabel={t('libraryDetail.descriptionFailed')} value={document?.note ?? resource.note ?? ''} maxLength={2000} update={document && !busy && !toolsBusy && (!readOnly || resource.kind === 'mcp') ? value => saveMetadata('note', value) : undefined} />
    </dl>
    {resource.kind === 'mcp' && <><DottedDivider className="library-skill-usage-divider" />
      <div className="library-skill-usage"><ResourceUsageSection resourceId={resource.id} usage={usage} agentConfig={agentConfig} /></div>
      <DottedDivider className="library-skill-usage-divider" />
      <div className="library-mcp-components"><span className="library-detail-label">{t('mcpTools.components')}</span>
        {document?.toolsCatalog ? <button type="button" className="library-mcp-tools-count" onClick={() => setToolsOpen(true)}>tools × {document.toolsCatalog.tools.length}</button> : <Button disabled={!document || busy || toolsBusy || dirty || !services.fetchTools} onClick={() => void fetchTools()}>{toolsBusy && <span className="modal-import-spinner" aria-hidden="true" />}{t('mcpTools.getTools')}</Button>}
        {toolsError && <span className="library-mcp-tools-error" role="status" title={toolsError}>{toolsError}</span>}
      </div>
      <h3 className="library-detail-label library-mcp-configuration-title">{t('libraryDetail.mcpConfiguration')}</h3></>}
    </div></div>
    {document ? <><InstructionEditor maximized={maximized} onToggleMaximize={() => setMaximized(value => !value)} body={body} onChange={setBody} onSave={() => void save()} busy={busy || toolsBusy} dirty={dirty} readOnly={readOnly} language={resource.kind === 'mcp' ? 'json' : 'markdown'} /></> : <p role="status">{failed ? <button onClick={() => { setError(null); setAttempt(value => value + 1) }}>{t('libraryDetail.retry')}</button> : t('libraryDetail.loading')}</p>}
    {toolsOpen && document?.toolsCatalog && <ActionDialog closeOnBackdrop initialFocus="container" className="modal-library-mcp-tools" title={<>tools × {document.toolsCatalog.tools.length}<CloseButton placement="dialog" label={t('skillImport.close')} onClick={() => setToolsOpen(false)} /></>} onClose={() => setToolsOpen(false)} footer={null}>
      <div className="library-mcp-tools-viewport"><div className="library-mcp-tools-list" data-custom-scrollbar>{document.toolsCatalog.tools.map((tool, index) => <details key={`${tool.name}:${index}`}>
        <summary><span aria-hidden="true" className="ui-symbol ui-symbol--chevron-right library-mcp-tool-chevron" /><span className="library-mcp-tool-name">{tool.name}</span><span className="library-mcp-tool-size">≈ {estimateTokensFromBytes(tool.sizeBytes).toLocaleString()} tokens</span></summary>
        <p>{tool.description || <EmptyValue />}</p>
      </details>)}</div></div><div className="library-mcp-tools-total"><span>All</span><span className="library-mcp-tool-size">≈ {document.toolsCatalog.tools.reduce((total, tool) => total + estimateTokensFromBytes(tool.sizeBytes), 0).toLocaleString()} tokens</span></div>
    </ActionDialog>}
    {picker && <TagPicker selectedTags={document?.tags ?? []} availableTags={availableTags} onApply={tags => void save(tags)} onClose={() => setPicker(false)} />}
    {error && <OperationErrorModal error={error} onClose={() => setError(null)} />}
  </div>
}
