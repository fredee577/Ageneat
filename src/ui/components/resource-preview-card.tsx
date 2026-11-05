import { DottedDivider } from './dotted-divider'
import { Switch } from './switch'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkFrontmatter from 'remark-frontmatter'
import type { Preferences } from '../../contracts/preferences'
import { resourcePreviewInformation } from '../../application/resource-preview'
import type { GatewayResult } from '../../application/ports/native-gateway'
import { lazy, Suspense, createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { ResourcePreviewDocument, ResourcePreviewItem, ResourcePreviewRequest, ResourcePreviewRevealRequest, ResourcePreviewContent, ResourcePreviewLocation } from '../../contracts/resource-preview'
import { estimateTokensFromBytes } from '../../domain/token-estimate'
import { formatFileSize } from '../formatters/file-size'

export const ResourcePreviewRevealContext = createContext<((request: ResourcePreviewRevealRequest) => Promise<GatewayResult<void>>) | undefined>(undefined)

export const ResourcePreviewModeContext = createContext<Preferences['markdownPreviewMode']>('source')

const CodeEditor = lazy(() => import('./code-editor'))

export const ResourcePreviewLoaderContext = createContext<((item: ResourcePreviewItem, location: ResourcePreviewLocation) => Promise<ResourcePreviewContent>) | undefined>(undefined)

type Reader = (request: ResourcePreviewRequest) => Promise<ResourcePreviewDocument>
export const ResourcePreviewReaderContext = createContext<Reader | undefined>(undefined)
export const ResourcePreviewScopeContext = createContext<{ agentId: ResourcePreviewRequest['agentId']; scope: 'project' | 'user'; projectPath: string; revision?: string }>({ agentId: 'codex', scope: 'project', projectPath: '' })
interface ResourcePreviewCardProps {
  item: ResourcePreviewItem
  document?: ResourcePreviewDocument
  loading?: boolean
  error?: string
}
interface ResourcePreviewProps {
  item: ResourcePreviewItem
  children?: ReactNode
}

export function OverviewResourcePreviewCard(props: ResourcePreviewCardProps) {
  return <EditResourcePreviewCard {...props} status={<ResourcePreviewStatus item={props.item} document={props.document} />} />
}

// 基础内容不感知使用场景，Overview 仅通过插槽追加状态。 / Base content is context-independent; Overview adds a status slot only.
export function EditResourcePreviewCard({ item, status, document, loading = false, error }: ResourcePreviewCardProps & { status?: ReactNode }) {
  const { t } = useTranslation()
  const previewMode = useContext(ResourcePreviewModeContext)
  // 快捷切换仅对当前浮窗生效，重新打开沿用设置。 / Keep the override local; reopening uses the preference.
  const [localMode, setLocalMode] = useState<Preferences['markdownPreviewMode'] | null>(null)
  const isMarkdown = item.kind !== 'mcp' && item.kind !== 'plugin'
  const renderMarkdown = (localMode ?? previewMode) === 'rendered' && isMarkdown
  const body = document?.text ?? item.body
  const fields: Array<[string, string | undefined]> = [[t('resourcePreview.identifier'), item.identifier], [t('resourcePreview.version'), item.version], [t('resourcePreview.size'), item.metrics ? formatFileSize(item.metrics.skillTotalBytes) : undefined], [t('resourcePreview.preload'), item.metrics ? `≈ ${estimateTokensFromBytes(item.metrics.preloadBytes)} ${t('resourcePreview.tokens').toLowerCase()}` : undefined], [t('resourcePreview.tokens'), item.tokens?.toLocaleString()]]
  return <>
    <header><span className={`resource-preview-card__type resource-preview-card__type--${item.kind}`}>{item.kind}</span><strong>{item.name}</strong></header>
    {status}
    <section className="resource-preview-card__information"><dl>{fields.filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
      {loading && <p role="status">{t('resourcePreview.loading')}</p>}{error && <p className="resource-preview-card__error">{t('resourcePreview.loadFailed', { error })}</p>}
      {item.kind === 'preset' && <PresetPreview item={item} />}
      {item.kind !== 'preset' && body && <div className="resource-preview-card__text">
        {isMarkdown && <div className="resource-preview-card__toolbar"><span>{t(renderMarkdown ? 'settingsPage.markdownRendered' : 'settingsPage.markdownSource')}</span><Switch className="resource-preview-card__mode-switch" checked={renderMarkdown} label={t('settingsPage.markdownPreviewMode')} onCheckedChange={checked => setLocalMode(checked ? 'rendered' : 'source')} /></div>}
        <div className={renderMarkdown ? "resource-preview-card__markdown" : "resource-preview-card__source"}>
        {renderMarkdown ? <><Markdown remarkPlugins={[remarkFrontmatter, remarkGfm]} remarkRehypeOptions={{ handlers: {
          // 信息头按纯文本展示，正文继续渲染。 / Show frontmatter literally while rendering the body.
          yaml: (_state, node) => ({ type: 'element', tagName: 'pre', properties: { className: ['resource-preview-card__frontmatter'] }, children: [{ type: 'text', value: `---\n${'value' in node ? String(node.value) : ''}\n---` }] }),
        } }}>{body}</Markdown>{document?.truncated && <p>…</p>}</> :
        <Suspense fallback={<pre>{document?.text ?? item.body}{document?.truncated ? '\n…' : ''}</pre>}>
          <CodeEditor value={`${document?.text ?? item.body}${document?.truncated ? '\n…' : ''}`} language={item.kind === 'mcp' || item.kind === 'plugin' ? 'json' : 'markdown'} disabled onChange={() => {}} />
        </Suspense>}
      </div></div>}
    </section>
  </>
}

function PresetPreview({ item }: { item: ResourcePreviewItem }) {
  const preset = item.preset
  const agent = preset?.agent
  const names: Record<string, string> = { claude: 'Claude', codex: 'Codex', piAgent: 'Pi', hermesAgent: 'Hermes', all: 'All' }
  const groups = [...new Set(preset?.resources.map(resource => resource.kind) ?? [])].sort((a, b) => Number(b === 'instruction') - Number(a === 'instruction'))
  return <div className="resource-preview-card__preset">
    <dl><div><dt>For</dt><dd>{agent ? names[agent] ?? agent : '—'}</dd></div><div><dt>Note</dt><dd>{preset?.note || '—'}</dd></div></dl>
    {groups.map(kind => <div className="resource-preview-card__preset-group" key={kind}><h4><span>{kind.toUpperCase()}</span><DottedDivider /></h4><ul>{preset?.resources.filter(resource => resource.kind === kind).map((resource, index) => <li key={`${resource.id}:${index}`}>{resource.name}</li>)}</ul></div>)}
  </div>
}

function ResourcePreviewStatus({ item, document }: Pick<ResourcePreviewCardProps, 'item' | 'document'>) {
  const { t } = useTranslation()
  const reveal = useContext(ResourcePreviewRevealContext)
  const scope = useContext(ResourcePreviewScopeContext)
  const [revealFailed, setRevealFailed] = useState(false)
  const [revealing, setRevealing] = useState(false)
  const revealPath = async (path: string) => {
    if (!reveal || revealing) return
    setRevealing(true)
    setRevealFailed(false)
    try {
      const result = await reveal({ path, scope: item.source && !item.source.native ? 'library' : scope.scope, projectPath: scope.projectPath })
      setRevealFailed(!result.ok)
    } catch { setRevealFailed(true) } finally { setRevealing(false) }
  }
  const status = (item.status ?? []).map(([key, value]) => [key, value] as [string, string | undefined])
  const linkTarget = t('resourcePreview.linkTarget')
  const writeMode = t('resourcePreview.writeMode')
  if (document?.target) { const index = status.findIndex(([key]) => key === 'Link target' || key === linkTarget); if (index >= 0) status.splice(index, 1); status.push([linkTarget, document.target]) }
  if (item.kind === 'skill' && document) {
    const index = status.findIndex(([key]) => key === 'Write mode' || key === writeMode)
    const value = document.target ? t('resourcePreview.symlink') : t('resourcePreview.copy')
    if (index < 0) status.push([writeMode, value])
    else if (!status[index][1]?.trim()) status[index] = [writeMode, value]
  }
  if (item.kind === 'skill') {
    // 仅规范卡片展示名称，不改变底层 copy / symlink 写入契约。 / Normalize display labels without changing the write contract.
    const mode = status.find(([key]) => key === 'Write mode' || key === writeMode)
    if (mode?.[1]) {
      const value = mode[1].toLowerCase()
      if (['symlink', 'link', t('resourcePreview.symlink').toLowerCase()].includes(value)) mode[1] = 'link'
      else if (['copy', t('resourcePreview.copy').toLowerCase()].includes(value)) mode[1] = 'copy'
    }
    for (let index = status.length - 1; index >= 0; index--) {
      const key = status[index][0]
      if (key === 'Access' || key === t('resourcePreview.access') || mode?.[1] === 'copy' && (key === 'Link target' || key === linkTarget)) status.splice(index, 1)
    }
  }
  const hiddenStatus = new Set(['Management', 'Current status', t('projects.management'), t('projects.currentStatus'), t('resourcePreview.management'), t('resourcePreview.currentStatus')])
  const displayStatus = status.filter(([key]) => !hiddenStatus.has(key)).map(([key, value]) => [(key === t('projects.configurationPath') ? t('resourcePreview.configurationPath') : previewText(key, t)), value?.trim() ? previewText(value, t) : undefined] as [string, string | undefined]).filter(([key]) => !['mcp', 'instruction'].includes(item.kind) || key === t('resourcePreview.configurationPath'))
  return <>
    <section className="resource-preview-card__status"><dl>{displayStatus.map(([key, value]) => {
      const isPath = key === t('resourcePreview.configurationPath')
      const project = scope.projectPath.replace(/\\/g, '/').replace(/\/$/, '')
      let displayValue = value
      // 仅缩短显示路径；定位仍使用原始路径。 / Format the label only; reveal keeps the original path.
      if (isPath && value && project && scope.scope === 'project' && !(item.source && !item.source.native)) {
        const path = value.replace(/\\/g, '/')
        const relative = path.startsWith(`${project}/`) ? path.slice(project.length + 1) : !/^(?:\/|[a-zA-Z]:|~)/.test(path) ? path.replace(/^\.\//, '') : undefined
        if (relative !== undefined) displayValue = `${project.split('/').at(-1)}/${relative}`
      }
      if (isPath && value && scope.scope === 'user' && !(item.source && !item.source.native) && !/^(?:\/|[a-zA-Z]:|~)/.test(value)) displayValue = `~/${value.replace(/^\.\//, '')}`
      return <div key={key}><dt>{key}</dt><dd>{isPath && value && reveal ? <button type="button" className="resource-preview-card__path" title={t('localFileActions.reveal')} disabled={revealing} onClick={() => void revealPath(value)}>{displayValue}</button> : displayValue || '—'}</dd></div>
    })}</dl>{displayStatus.length === 0 && <p>—</p>}</section>
    {revealFailed && <p role="alert" className="resource-preview-card__error">{t('resourcePreview.revealFailed')}</p>}
  </>
}

function previewText(value: string, t: (key: string) => string): string {
  const keys: Record<string, string> = { Access: 'access', 'Current status': 'currentStatus', 'Configuration path': 'configurationPath', 'Write mode': 'writeMode', 'Link target': 'linkTarget', Management: 'management', Reason: 'reason', Validation: 'validation', Passed: 'passed', Failed: 'failed', 'Protected · Read-only': 'protectedReadOnly', Modified: 'modified' }
  return keys[value] ? t(`resourcePreview.${keys[value]}`) : value
}
export function EditResourcePreview(props: ResourcePreviewProps) {
  return useResourcePreview(props, 'edit')
}

export function OverviewResourcePreview(props: ResourcePreviewProps) {
  return useResourcePreview(props, 'overview')
}

function useResourcePreview({ item, children }: ResourcePreviewProps, variant: 'edit' | 'overview') {
  const Card = variant === 'overview' ? OverviewResourcePreviewCard : EditResourcePreviewCard
  const { t } = useTranslation()
  const loader = useContext(ResourcePreviewLoaderContext)
  const reader = useContext(ResourcePreviewReaderContext), scope = useContext(ResourcePreviewScopeContext)
  const id = useId(), anchor = useRef<HTMLSpanElement>(null), card = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false), [position, setPosition] = useState<CSSProperties>({})
  const [content, setContent] = useState<({ key: string } & ResourcePreviewContent) | null>(null)
  const pending = useRef<{ key: string; promise: Promise<ResourcePreviewContent> } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const dragging = useRef(false)
  const resizing = useRef<{ x: number; left: number; width: number; top: number; edge: 'left' | 'right' } | null>(null)
  const key = JSON.stringify([item.resourceId, item.kind, item.name, item.identifier, item.path, item.source, item.revision, item.body, scope])
  const clear = () => { clearTimeout(timer.current) }
  const close = () => { clear(); dragging.current = false; resizing.current = null; setOpen(false) }
  const scheduleClose = () => { clear(); if (!dragging.current) timer.current = setTimeout(() => setOpen(false), 200) }
  const show = () => {
    clear()
    if (open) return
    timer.current = setTimeout(() => {
      const bounds = anchor.current?.getBoundingClientRect()
      if (!bounds) return
      // 默认宽度增加 15%，窄窗口仍保留两侧留白。 / Widen by 15% while preserving narrow-window margins.
      const width = Math.min(414, window.innerWidth - 24)
      // 首次挂载即使用最终宽度，避免滚动条测量未定位的浮窗。 / Position before mounting so scrollbars measure the final width.
      const left = bounds.left - width - 8
      const right = bounds.right + 8
      const fitsLeft = left >= 12
      const fitsRight = right + width <= window.innerWidth - 12
      // 优先方向不足时换边，两侧都不足则限制在窗口内。 / Flip when needed, then clamp to the viewport.
      const preferred = variant === 'overview' ? (fitsLeft ? left : right) : (fitsRight ? right : left)
      setPosition({ width, left: Math.max(12, Math.min(preferred, window.innerWidth - width - 12)), top: Math.max(12, Math.min(bounds.top, window.innerHeight - 432)) })
      // 重新打开时读取当前资源元数据，避免 Library 修改后继续显示旧描述。 / Refresh metadata on reopening after Library edits.
      if (loader) { setContent(null); pending.current = null }
      window.dispatchEvent(new CustomEvent('resource-preview-open', { detail: id }))
      setOpen(true)
    }, 400)
  }
  useEffect(() => {
    setOpen(false)
    return () => clearTimeout(timer.current)
  }, [key, variant])
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => { if (!card.current?.contains(event.target as Node) && !anchor.current?.contains(event.target as Node)) close() }
    const scroll = (event: Event) => { if (!card.current?.contains(event.target as Node)) close() }
    const keyboard = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    // 拖动滚动条时允许指针离开浮窗，松开后恢复关闭判断。 / Keep scrollbar drags open outside the popover until release.
    // 尺寸仅保存在当前浮窗状态，下次触发重新计算默认宽度。 / Keep size transient; each opening restores the default.
    const resize = (event: PointerEvent) => {
      const start = resizing.current
      if (!start) return
      const minWidth = Math.min(414, window.innerWidth - 24)
      const delta = event.clientX - start.x
      const right = start.left + start.width
      const left = start.edge === 'left' ? Math.max(12, Math.min(start.left + delta, right - minWidth)) : start.left
      const width = start.edge === 'left' ? right - left : Math.max(minWidth, Math.min(start.width + delta, window.innerWidth - start.left - 12))
      setPosition({ left, width, top: start.top })
    }
    const release = (event: PointerEvent) => {
      resizing.current = null
      if (!dragging.current) return
      dragging.current = false
      // 松开拖拽时也保留四周 10px 缓冲区，与悬停热区一致。 / Match the 10px hover buffer when releasing a drag.
      const icons = card.current?.querySelectorAll<HTMLElement>('.resource-preview-resize__icon') ?? []
      const inside = [card.current, anchor.current, ...icons].some(element => {
        const rect = element?.getBoundingClientRect()
        const buffer = element === card.current ? 10 : 0
        return rect && event.clientX >= rect.left - buffer && event.clientX <= rect.right + buffer && event.clientY >= rect.top - buffer && event.clientY <= rect.bottom + buffer
      })
      if (!inside || event.type === 'pointercancel') scheduleClose()
    }
    window.addEventListener('pointerdown', outside); window.addEventListener('scroll', scroll, true); window.addEventListener('resize', close); window.addEventListener('keydown', keyboard)
    window.addEventListener('pointermove', resize); window.addEventListener('pointerup', release, true); window.addEventListener('pointercancel', release, true)
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', close); window.removeEventListener('keydown', keyboard); window.removeEventListener('pointermove', resize); window.removeEventListener('pointerup', release, true); window.removeEventListener('pointercancel', release, true); dragging.current = false; resizing.current = null }
  }, [open])
  useEffect(() => {
    const other = (event: Event) => { if ((event as CustomEvent).detail !== id) close() }
    window.addEventListener('resource-preview-open', other)
    return () => window.removeEventListener('resource-preview-open', other)
  }, [id])
  useEffect(() => {
    if (!open || (!loader && (!reader || !item.source)) || content?.key === key) return
    let active = true
    if (pending.current?.key !== key) {
      const promise = loader ? loader(item, scope) : reader!({ agentId: scope.agentId, projectPath: scope.projectPath, scope: item.source!.native ? scope.scope : 'library', path: item.source!.path, kind: item.kind, resourceId: item.source!.resourceId, name: item.name }).then(document => ({ information: resourcePreviewInformation(item), document }))
      pending.current = { key, promise }
    }
    void pending.current.promise.then(value => { if (active) setContent({ key, ...value }) }).catch(error => { if (active) setContent({ key, information: resourcePreviewInformation(item), error: error instanceof Error ? error.message : t('resourcePreview.readFailed') }) })
    return () => { active = false }
  }, [open, key, reader, loader])
  const loading = Boolean((loader || reader && item.source) && content?.key !== key)
  const information = content?.key === key ? content.information : resourcePreviewInformation(item)
  const blur = (event: React.FocusEvent) => { if (!card.current?.contains(event.relatedTarget as Node) && !anchor.current?.contains(event.relatedTarget as Node)) scheduleClose() }
  return <><span className="resource-preview-trigger" title="" ref={anchor} tabIndex={0} aria-describedby={open ? id : undefined} onMouseEnter={show} onMouseLeave={scheduleClose} onFocus={show} onBlur={blur}>{children ?? item.name}</span>
    {open && createPortal(<div ref={card} id={id} role="dialog" aria-label={t('resourcePreview.dialogLabel', { name: item.name })} tabIndex={0} className="resource-preview-popover" style={position} onClick={event => event.stopPropagation()} onPointerDownCapture={() => { clear(); dragging.current = true }} onMouseEnter={clear} onMouseLeave={scheduleClose} onFocus={clear} onBlur={blur}>
      {/* 滚动区与其兄弟滚动条共享定位和交互边界。 / Share positioning and interaction bounds with the sibling scrollbar layer. */}
      {/* 正文就绪后才初始化滚动条，避免复用加载占位的滚动测量。 / Initialize scrollbars after content loads, never against placeholder geometry. */}
      <div className="resource-preview-card" aria-busy={loading}><Card item={{ ...item, ...information }} document={content?.key === key ? content.document : undefined} error={content?.key === key ? content.error : undefined} loading={loading} /></div>
      {(['left', 'right'] as const).map(edge => <div key={edge} className={`resource-preview-resize resource-preview-resize--${edge}`} aria-hidden="true" onPointerDown={event => {
        if (event.button !== 0) return
        event.preventDefault()
        clear()
        dragging.current = true
        resizing.current = { x: event.clientX, left: Number(position.left), width: Number(position.width), top: Number(position.top), edge }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}><span className="resource-preview-resize__icon" /></div>)}
    </div>, document.body)}
  </>
}
