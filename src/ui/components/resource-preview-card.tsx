import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { ResourcePreviewDocument, ResourcePreviewItem, ResourcePreviewRequest } from '../../contracts/resource-preview'
import { estimateTokensFromBytes } from '../../domain/token-estimate'
import { formatFileSize } from '../formatters/file-size'

type Reader = (request: ResourcePreviewRequest) => Promise<ResourcePreviewDocument>
export const ResourcePreviewReaderContext = createContext<Reader | undefined>(undefined)
export const ResourcePreviewScopeContext = createContext<{ agentId: ResourcePreviewRequest['agentId']; scope: 'project' | 'user'; projectPath: string; revision?: string }>({ agentId: 'codex', scope: 'project', projectPath: '' })
export function ResourcePreviewCard({ item, showStatus = false, document, loading = false, error }: { item: ResourcePreviewItem; showStatus?: boolean; document?: ResourcePreviewDocument; loading?: boolean; error?: string }) {
  const status = [...(item.status ?? [])]
  if (document?.target) { const index = status.findIndex(([key]) => key === 'Link target'); if (index >= 0) status.splice(index, 1); status.push(['Link target', document.target]) }
  if (showStatus && item.kind === 'skill' && document && !status.some(([key, value]) => key === 'Write mode' && value)) status.push(['Write mode', document.target ? 'Symlink' : 'Copy'])
  const fields: Array<[string, string | undefined]> = [['Identifier', item.identifier], ['Version', item.version], ['Source', item.path], ['Size', item.metrics ? formatFileSize(item.metrics.skillTotalBytes) : undefined], ['Preload', item.metrics ? `≈ ${estimateTokensFromBytes(item.metrics.preloadBytes)} tokens` : undefined], ['Tokens', item.tokens?.toLocaleString()]]
  return <>
    <header><span className="resource-preview-card__type">{item.kind}</span><strong>{item.name}</strong></header>
    {showStatus && <section><h4>Status</h4><dl>{status.filter(([, value]) => value !== undefined).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value || '—'}</dd></div>)}</dl>{!status.some(([, value]) => value !== undefined) && <p>—</p>}</section>}
    <section><h4>Basic information</h4>{item.description && <p>{item.description}</p>}<dl>{fields.filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
      {loading && <p role="status">Loading…</p>}{error && <p className="resource-preview-card__error">Could not load preview: {error}</p>}
      {(document?.text ?? item.body) && <pre>{document?.text ?? item.body}{document?.truncated ? '\n…' : ''}</pre>}
    </section>
  </>
}
export function ResourcePreview({ item, showStatus = false, children }: { item: ResourcePreviewItem; showStatus?: boolean; children?: ReactNode }) {
  const reader = useContext(ResourcePreviewReaderContext), scope = useContext(ResourcePreviewScopeContext)
  const id = useId(), anchor = useRef<HTMLSpanElement>(null), card = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false), [position, setPosition] = useState<CSSProperties>({})
  const [content, setContent] = useState<{ key: string; document?: ResourcePreviewDocument; error?: string } | null>(null)
  const pending = useRef<{ key: string; promise: Promise<ResourcePreviewDocument> } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const key = JSON.stringify([item.source, item.revision, scope])
  const clear = () => { clearTimeout(timer.current) }
  const close = () => { clear(); setOpen(false) }
  const scheduleClose = () => { clear(); timer.current = setTimeout(() => setOpen(false), 200) }
  const show = () => { clear(); timer.current = setTimeout(() => { window.dispatchEvent(new CustomEvent('resource-preview-open', { detail: id })); setOpen(true) }, 400) }
  useEffect(() => {
    setOpen(false)
    return () => clearTimeout(timer.current)
  }, [key])
  useEffect(() => {
    if (!open) return
    const bounds = anchor.current?.getBoundingClientRect()
    if (bounds) {
      const width = Math.min(360, window.innerWidth - 24)
      setPosition({ width, left: Math.max(12, bounds.right + width + 12 <= window.innerWidth ? bounds.right + 8 : bounds.left - width - 8), top: Math.max(12, Math.min(bounds.top, window.innerHeight - 432)) })
    }
    const outside = (event: Event) => { if (!card.current?.contains(event.target as Node) && !anchor.current?.contains(event.target as Node)) close() }
    const scroll = (event: Event) => { if (!card.current?.contains(event.target as Node)) close() }
    const keyboard = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    window.addEventListener('pointerdown', outside); window.addEventListener('scroll', scroll, true); window.addEventListener('resize', close); window.addEventListener('keydown', keyboard)
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', close); window.removeEventListener('keydown', keyboard) }
  }, [open])
  useEffect(() => {
    const other = (event: Event) => { if ((event as CustomEvent).detail !== id) close() }
    window.addEventListener('resource-preview-open', other)
    return () => window.removeEventListener('resource-preview-open', other)
  }, [id])
  useEffect(() => {
    if (!open || !reader || !item.source || content?.key === key) return
    let active = true
    const request: ResourcePreviewRequest = { agentId: scope.agentId, projectPath: scope.projectPath, scope: item.source.native ? scope.scope : 'library', path: item.source.path, kind: item.kind, resourceId: item.source.resourceId, name: item.name }
    if (pending.current?.key !== key) pending.current = { key, promise: reader(request) }
    void pending.current.promise.then(document => { if (active) setContent({ key, document }) }).catch(error => { if (active) setContent({ key, error: error instanceof Error ? error.message : 'Read failed' }) })
    return () => { active = false }
  }, [open, key, reader])
  const blur = (event: React.FocusEvent) => { if (!card.current?.contains(event.relatedTarget as Node) && !anchor.current?.contains(event.relatedTarget as Node)) scheduleClose() }
  return <><span className="resource-preview-trigger" title="" ref={anchor} tabIndex={0} aria-describedby={open ? id : undefined} onMouseEnter={show} onMouseLeave={scheduleClose} onFocus={show} onBlur={blur}>{children ?? item.name}</span>
    {open && createPortal(<div ref={card} id={id} role="dialog" aria-label={`${item.name} preview`} tabIndex={0} className="resource-preview-card" style={position} onClick={event => event.stopPropagation()} onMouseEnter={clear} onMouseLeave={scheduleClose} onFocus={clear} onBlur={blur}>
      <ResourcePreviewCard item={item} showStatus={showStatus} document={content?.key === key ? content.document : undefined} error={content?.key === key ? content.error : undefined} loading={Boolean(reader && item.source && content?.key !== key)} />
    </div>, document.body)}
  </>
}
