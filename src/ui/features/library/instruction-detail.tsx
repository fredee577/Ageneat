import { EditableDetailField } from './editable-detail-field'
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


export function InstructionDetail({ resource, usage, agentConfig, services, availableTags, onTagsSaved, onDescriptionSaved, onReveal, onDirtyChange }: { resource: LibraryBrowserItem; usage?: ResourceUsage; agentConfig: AgentConfig; services: InstructionServices; availableTags: string[]; onTagsSaved: (tags: string[]) => void; onDescriptionSaved?: (description: string) => void; onReveal: (path: string) => Promise<GatewayResult<void>>; onDirtyChange: (dirty: boolean) => void }) {
  const { t } = useTranslation()
  const editorSave = useContext(EditorSaveContext)
  const notifySaved = useContext(EditorSavedContext)
  const readOnly = resource.kind === 'mcp' || resource.access === 'readOnly'
  const [document, setDocument] = useState<InstructionDocument | null>(null)
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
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
  const save = async (tags?: string[]) => {
    if (!document || busy || resource.access === 'readOnly' || (readOnly && !tags)) return false
    setBusy(true)
    try {
    const result = await services.save({ resourceId: resource.id, path: resource.path!, expectedChecksum: document.checksum, ...(tags ? { tags } : { body }) })
    if (result.ok) { setDocument(result.value); if (!tags) { setBody(result.value.body); notifySaved() } onTagsSaved(result.value.tags) } else setError(result.error)
    return result.ok
    } catch { setError({ code: 'operationFailed', params: {} }); return false }
    finally { setBusy(false) }
  }
  const saveDescription = async (description: string): Promise<GatewayResult<string>> => {
    if (!document || busy || readOnly) return { ok: false, error: { code: 'preconditionFailed', params: {} } }
    setBusy(true)
    try {
      const result = await services.save({ resourceId: resource.id, path: resource.path!, expectedChecksum: document.checksum, description })
      if (!result.ok) return result
      setDocument(result.value)
      const saved = result.value.description ?? description.trim()
      onDescriptionSaved?.(saved)
      return { ok: true, value: saved }
    } finally { setBusy(false) }
  }
  useLayoutEffect(() => { editorSave.current = () => save(); return () => { editorSave.current = null } })
  return <div className={`library-instruction-detail${readOnly ? ' library-mcp-detail' : ''}`}>
    <button className="library-skill-path" type="button" title={t('libraryDetail.revealInFinder')} onClick={() => void onReveal(resource.path!).then(result => { if (!result.ok) setError(result.error) })}><img src="/asset/folder-open.svg" alt="" /><span>{resource.path}</span></button>
    <div className="library-instruction-summary"><span><b className="library-detail-label">{t('libraryDetail.name')}:</b> {resource.name}</span>
    <div className="library-instruction-tags"><b className="library-detail-label">{t('libraryDetail.tags')}:</b><div className="library-skill-tags">{(document?.tags ?? resource.tags).map(tag => <Tag key={tag} label={tag} selected variant="outline" disabled={!document || busy || resource.access === 'readOnly'} removeLabel={t('libraryDetail.removeTag', { tag })} onRemove={() => void save(document!.tags.filter(value => value !== tag))} />)}<TagAddButton label={t('libraryDetail.chooseTags')} disabled={!document || busy || resource.access === 'readOnly'} onClick={() => setPicker(true)} /></div></div></div>
    {resource.kind === 'instruction' && <dl className="library-api-key-detail__fields library-instruction-description">
      <EditableDetailField label={t('libraryDetail.description')} editLabel={t('libraryDetail.editDescription')} errorLabel={t('libraryDetail.descriptionFailed')} value={document?.description ?? resource.description} maxLength={2000} update={document && !busy && !readOnly ? saveDescription : undefined} />
    </dl>}
    {resource.kind === 'mcp' && <><DottedDivider className="library-skill-usage-divider" />
      <div className="library-skill-usage"><ResourceUsageSection resourceId={resource.id} usage={usage} agentConfig={agentConfig} /></div>
      <DottedDivider className="library-skill-usage-divider" /></>}
    {document ? <>{resource.kind === 'mcp' && <h3 className="library-detail-label library-mcp-configuration-title">{t('libraryDetail.mcpConfiguration')}</h3>}<InstructionEditor body={body} onChange={setBody} onSave={() => void save()} busy={busy} dirty={dirty} readOnly={readOnly} language={resource.kind === 'mcp' ? 'json' : 'markdown'} /></> : <p role="status">{failed ? <button onClick={() => { setError(null); setAttempt(value => value + 1) }}>{t('libraryDetail.retry')}</button> : t('libraryDetail.loading')}</p>}
    {picker && <TagPicker selectedTags={document?.tags ?? []} availableTags={availableTags} onApply={tags => void save(tags)} onClose={() => setPicker(false)} />}
    {error && <OperationErrorModal error={error} onClose={() => setError(null)} />}
  </div>
}
