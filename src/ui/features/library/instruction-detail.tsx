import { ResourceUsageSection } from '../../components/resource-usage-section'
import type { ResourceUsage } from '../../../contracts/resource-usage'
import type { AgentConfig } from '../../../contracts/agent-config'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LibraryBrowserItem } from '../../../application/library-browser'
import type { InstructionServices } from '../../../application/library-instruction'
import type { InstructionDocument } from '../../../contracts/library-instruction'
import type { AppError } from '../../../contracts/app-error'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import { estimateTokensFromBytes } from '../../../domain/token-estimate'
import { Tag, TagAddButton } from '../../components/tag'
import { TagPicker } from '../../components/tag-picker'
import { OperationErrorModal } from '../../components/operation-error-modal'
import { formatNumber } from '../../formatters/locale'
const CodeEditor = lazy(() => import('../../components/code-editor'))

export function InstructionDetail({ resource, usage, agentConfig, services, availableTags, onTagsSaved, onReveal, onDirtyChange }: { resource: LibraryBrowserItem; usage?: ResourceUsage; agentConfig: AgentConfig; services: InstructionServices; availableTags: string[]; onTagsSaved: (tags: string[]) => void; onReveal: (path: string) => Promise<GatewayResult<void>>; onDirtyChange: (dirty: boolean) => void }) {
  const { i18n } = useTranslation()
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
    if (!document || busy || resource.access === 'readOnly' || (readOnly && !tags)) return
    setBusy(true)
    const result = await services.save({ resourceId: resource.id, path: resource.path!, expectedChecksum: document.checksum, ...(tags ? { tags } : { body }) })
    if (result.ok) { setDocument(result.value); if (!tags) setBody(result.value.body); onTagsSaved(result.value.tags) } else setError(result.error)
    setBusy(false)
  }
  return <div className={`library-instruction-detail${readOnly ? ' library-mcp-detail' : ''}`}>
    <button className="library-skill-path" type="button" title="Reveal in Finder" onClick={() => void onReveal(resource.path!).then(result => { if (!result.ok) setError(result.error) })}><img src="/asset/folder-open.svg" alt="" /><span>{resource.path}</span></button>
    <div className="library-instruction-summary"><span><b>Name:</b> {resource.name}</span>
    <div className="library-instruction-tags"><b>Tags:</b><div className="library-skill-tags">{(document?.tags ?? resource.tags).map(tag => <Tag key={tag} label={tag} selected variant="outline" disabled={!document || busy || resource.access === 'readOnly'} removeLabel={`Remove ${tag}`} onRemove={() => void save(document!.tags.filter(value => value !== tag))} />)}<TagAddButton label="Choose tags" disabled={!document || busy || resource.access === 'readOnly'} onClick={() => setPicker(true)} /></div></div></div>
    {resource.kind === 'mcp' && <ResourceUsageSection resourceId={resource.id} usage={usage} agentConfig={agentConfig} />}
    {document ? <div className="library-instruction-editor"><Suspense fallback={<p>Loading editor…</p>}><CodeEditor language={resource.kind === 'mcp' ? 'json' : 'markdown'} value={body} onChange={setBody} disabled={busy || readOnly} /></Suspense>{!readOnly && <footer><span className="library-instruction-tokens"><span className="library-instruction-token-count">≈ {formatNumber(estimateTokensFromBytes(new TextEncoder().encode(body).length), i18n.language)}</span>{'\u00a0\u00a0\u00a0'}<small>tokens</small></span><span role="status">{busy ? 'Saving…' : dirty ? 'Unsaved changes' : ''}</span><button type="button" disabled={busy || !dirty} onClick={() => void save()}>Save</button></footer>}</div> : <p role="status">{failed ? <button onClick={() => { setError(null); setAttempt(value => value + 1) }}>Retry</button> : 'Loading…'}</p>}
    {picker && <TagPicker selectedTags={document?.tags ?? []} availableTags={availableTags} onApply={tags => void save(tags)} onClose={() => setPicker(false)} />}
    {error && <OperationErrorModal error={error} onClose={() => setError(null)} />}
  </div>
}
