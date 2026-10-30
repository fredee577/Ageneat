import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { ResourcePreviewDocument, ResourcePreviewItem, ResourcePreviewRequest } from '../../contracts/resource-preview'
import { estimateTokensFromBytes } from '../../domain/token-estimate'
import { formatFileSize } from '../formatters/file-size'

type Reader = (request: ResourcePreviewRequest) => Promise<ResourcePreviewDocument>
export const ResourcePreviewReaderContext = createContext<Reader | undefined>(undefined)
export const ResourcePreviewScopeContext = createContext<{ agentId: ResourcePreviewRequest['agentId']; scope: 'project' | 'user'; projectPath: string; revision?: string }>({ agentId: 'codex', scope: 'project', projectPath: '' })
export function ResourcePreviewCard({ item, showStatus = false, document, loading = false, error }: { item: ResourcePreviewItem; showStatus?: boolean; document?: ResourcePreviewDocument; loading?: boolean; error?: string }) {
  const { t } = useTranslation()
  const status = [...(item.status ?? [])]
  const linkTarget = t('resourcePreview.linkTarget')
  const writeMode = t('resourcePreview.writeMode')
  if (document?.target) { const index = status.findIndex(([key]) => key === 'Link target' || key === linkTarget); if (index >= 0) status.splice(index, 1); status.push([linkTarget, document.target]) }
  if (showStatus && item.kind === 'skill' && document && !status.some(([key, value]) => (key === 'Write mode' || key === writeMode) && value)) status.push([writeMode, document.target ? t('resourcePreview.symlink') : t('resourcePreview.copy')])
  const fields: Array<[string, string | undefined]> = [[t('resourcePreview.identifier'), item.identifier], [t('resourcePreview.version'), item.version], [t('resourcePreview.source'), item.path], [t('resourcePreview.size'), item.metrics ? formatFileSize(item.metrics.skillTotalBytes) : undefined], [t('resourcePreview.preload'), item.metrics ? `≈ ${estimateTokensFromBytes(item.metrics.preloadBytes)} ${t('resourcePreview.tokens').toLowerCase()}` : undefined], [t('resourcePreview.tokens'), item.tokens?.toLocaleString()]]
  const displayStatus = status.map(([key, value]) => [previewText(key, t), previewText(value ?? '', t)] as [string, string | undefined])
  return <>
    <header><span className="resource-preview-card__type">{item.kind}</span><strong>{item.name}</strong></header>
    {showStatus && <section><h4>{t('resourcePreview.status')}</h4><dl>{displayStatus.filter(([, value]) => value !== undefined).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value || '—'}</dd></div>)}</dl>{!displayStatus.some(([, value]) => value !== undefined) && <p>—</p>}</section>}
    <section><h4>{t('resourcePreview.basicInformation')}</h4>{item.description && <p>{item.description}</p>}<dl>{fields.filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
      {loading && <p role="status">{t('resourcePreview.loading')}</p>}{error && <p className="resource-preview-card__error">{t('resourcePreview.loadFailed', { error })}</p>}
      {(document?.text ?? item.body) && <pre>{document?.text ?? item.body}{document?.truncated ? '\n…' : ''}</pre>}
    </section>
  </>
}

function previewText(value: string, t: (key: string) => string): string {
  const keys: Record<string, string> = { Access: 'access', 'Current status': 'currentStatus', 'Configuration path': 'configurationPath', 'Write mode': 'writeMode', 'Link target': 'linkTarget', Management: 'management', Reason: 'reason', Validation: 'validation', Passed: 'passed', Failed: 'failed', 'Protected · Read-only': 'protectedReadOnly', Modified: 'modified' }
  return keys[value] ? t(`resourcePreview.${keys[value]}`) : value
}
export function ResourcePreview({ item, showStatus = false, children }: { item: ResourcePreviewItem; showStatus?: boolean; children?: ReactNode }) {
  const { t } = useTranslation()
  const reader = useContext(ResourcePreviewReaderContext), scope = useContext(ResourcePreviewScopeContext)
  const id = useId(), anchor = useRef<HTMLSpanElement>(null), card = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false), [position, setPosition] = useState<CSSProperties>({})
  const [content, setContent] = useState<{ key: string; document?: ResourcePreviewDocument; error?: string } | null>(null)
  const pending = useRef<{ key: string; promise: Promise<ResourcePreviewDocument> } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const dragging = useRef(false)
  const key = JSON.stringify([item.source, item.revision, scope])
  const clear = () => { clearTimeout(timer.current) }
  const close = () => { clear(); dragging.current = false; setOpen(false) }
  const scheduleClose = () => { clear(); if (!dragging.current) timer.current = setTimeout(() => setOpen(false), 200) }
  const show = () => {
    clear()
    timer.current = setTimeout(() => {
      const bounds = anchor.current?.getBoundingClientRect()
      if (!bounds) return
      const width = Math.min(360, window.innerWidth - 24)
      // 首次挂载即使用最终宽度，避免滚动条测量未定位的浮窗。 / Position before mounting so scrollbars measure the final width.
      setPosition({ width, left: Math.max(12, bounds.right + width + 12 <= window.innerWidth ? bounds.right + 8 : bounds.left - width - 8), top: Math.max(12, Math.min(bounds.top, window.innerHeight - 432)) })
      window.dispatchEvent(new CustomEvent('resource-preview-open', { detail: id }))
      setOpen(true)
    }, 400)
  }
  useEffect(() => {
    setOpen(false)
    return () => clearTimeout(timer.current)
  }, [key])
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => { if (!card.current?.contains(event.target as Node) && !anchor.current?.contains(event.target as Node)) close() }
    const scroll = (event: Event) => { if (!card.current?.contains(event.target as Node)) close() }
    const keyboard = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    // 拖动滚动条时允许指针离开浮窗，松开后恢复关闭判断。 / Keep scrollbar drags open outside the popover until release.
    const release = (event: PointerEvent) => {
      if (!dragging.current) return
      dragging.current = false
      const inside = [card.current, anchor.current].some(element => {
        const rect = element?.getBoundingClientRect()
        return rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom
      })
      if (!inside || event.type === 'pointercancel') scheduleClose()
    }
    window.addEventListener('pointerdown', outside); window.addEventListener('scroll', scroll, true); window.addEventListener('resize', close); window.addEventListener('keydown', keyboard)
    window.addEventListener('pointerup', release, true); window.addEventListener('pointercancel', release, true)
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', close); window.removeEventListener('keydown', keyboard); window.removeEventListener('pointerup', release, true); window.removeEventListener('pointercancel', release, true); dragging.current = false }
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
    void pending.current.promise.then(document => { if (active) setContent({ key, document }) }).catch(error => { if (active) setContent({ key, error: error instanceof Error ? error.message : t('resourcePreview.readFailed') }) })
    return () => { active = false }
  }, [open, key, reader])
  const loading = Boolean(reader && item.source && content?.key !== key)
  const blur = (event: React.FocusEvent) => { if (!card.current?.contains(event.relatedTarget as Node) && !anchor.current?.contains(event.relatedTarget as Node)) scheduleClose() }
  return <><span className="resource-preview-trigger" title="" ref={anchor} tabIndex={0} aria-describedby={open ? id : undefined} onMouseEnter={show} onMouseLeave={scheduleClose} onFocus={show} onBlur={blur}>{children ?? item.name}</span>
    {open && createPortal(<div ref={card} id={id} role="dialog" aria-label={t('resourcePreview.dialogLabel', { name: item.name })} tabIndex={0} className="resource-preview-popover" style={position} onClick={event => event.stopPropagation()} onPointerDownCapture={() => { clear(); dragging.current = true }} onMouseEnter={clear} onMouseLeave={scheduleClose} onFocus={clear} onBlur={blur}>
      {/* 滚动区与其兄弟滚动条共享定位和交互边界。 / Share positioning and interaction bounds with the sibling scrollbar layer. */}
      {/* 正文就绪后才初始化滚动条，避免复用加载占位的滚动测量。 / Initialize scrollbars after content loads, never against placeholder geometry. */}
      <div className="resource-preview-card" aria-busy={loading}><ResourcePreviewCard item={item} showStatus={showStatus} document={content?.key === key ? content.document : undefined} error={content?.key === key ? content.error : undefined} loading={loading} /></div>
    </div>, document.body)}
  </>
}
