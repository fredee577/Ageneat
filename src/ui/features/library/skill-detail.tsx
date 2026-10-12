import { TagPicker } from '../../components/tag-picker'
import { Tag, TagAddButton } from '../../components/tag'
import { useEffect, useState } from 'react'
import type { LibraryBrowserItem } from '../../../application/library-browser'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { LibraryFileNode } from '../../../contracts/library'
import type { AppError } from '../../../contracts/app-error'
import { estimateTokensFromBytes } from '../../../domain/token-estimate'
import { formatFileSize } from '../../formatters/file-size'
import { DottedDivider } from '../../components/dotted-divider'
import { OperationErrorModal } from '../../components/operation-error-modal'

export type ReadSkillTree = (id: string, path: string) => Promise<GatewayResult<LibraryFileNode[]>>

function FileTree({ nodes }: { nodes: LibraryFileNode[] }) {
  return <ul className="library-file-tree">{nodes.filter(node => node.kind === 'directory' || !['meta.json', 'resource-meta.json'].includes(node.name)).map(node => <li key={node.name}>
    {node.kind === 'directory' ? <details><summary>{node.name}<span>/</span></summary>
      {node.children.length ? <FileTree nodes={node.children} /> : <p className="library-file-tree__empty">Empty folder</p>}
    </details> : <span className="library-file-tree__file">{node.name}{node.kind === 'symlink' && <span className="library-file-tree__link">Symlink</span>}</span>}
  </li>)}</ul>
}

export function SkillDetail({ resource, readTree, onReveal, availableTags, onSaveTags }: { resource: LibraryBrowserItem; availableTags: string[]; onSaveTags: (tags: string[]) => Promise<GatewayResult<string[]>>; readTree: ReadSkillTree; onReveal: (path: string) => Promise<GatewayResult<void>> }) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [savingTags, setSavingTags] = useState(false)
  const saveTags = async (tags: string[]) => {
    if (savingTags) return
    setSavingTags(true)
    try { const result = await onSaveTags(tags); if (!result.ok) setError(result.error) }
    catch { setError({ code: 'operationFailed', params: {} }) }
    finally { setSavingTags(false) }
  }
  const [nodes, setNodes] = useState<LibraryFileNode[] | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    setNodes(null); setFailed(false); setError(null)
    void readTree(resource.id, resource.path ?? '').then(result => {
      if (!active) return
      if (result.ok) setNodes(result.value)
      else { setFailed(true); setError(result.error) }
    }).catch(() => { if (active) { setFailed(true); setError({ code: 'operationFailed', params: {} }) } })
    return () => { active = false }
  }, [resource.id, resource.path, readTree, attempt])
  const metrics = resource.skillMetrics
  const [sizeValue, sizeUnit] = metrics ? formatFileSize(metrics.skillTotalBytes).split(' ') : ['—', '']
  return <div className="library-skill-detail">
    <div className="library-skill-metrics">
      <div><span>Preload</span><strong>{metrics ? estimateTokensFromBytes(metrics.preloadBytes).toLocaleString() : '—'}</strong><small>Est. tokens</small></div>
      <div><span>SKILL.md</span><strong>{metrics ? estimateTokensFromBytes(metrics.fullLoadBytes).toLocaleString() : '—'}</strong><small>Est. tokens</small></div>
      <div><span>Skill size</span><strong>{sizeValue}</strong><small>{sizeUnit || '\u00a0'}</small></div>
    </div>
    <DottedDivider />
    <div className="library-skill-info">
      <button type="button" className="library-skill-path" title="Reveal in Finder" disabled={!resource.path} onClick={() => {
        void onReveal(resource.path!).then(result => { if (!result.ok) setError(result.error) }).catch(() => setError({ code: 'operationFailed', params: {} }))
      }}><img src="/asset/folder-open.svg" alt="" /><span>{resource.path}</span></button>
      <dl><dt>Name</dt><dd>{resource.name}</dd><dt>Description</dt><dd>{resource.description || '—'}</dd><dt>Tags</dt><dd className="library-skill-tags">{resource.tags.map(tag => <Tag key={tag} label={tag} selected disabled={savingTags} removeLabel={`Remove ${tag}`} onRemove={() => void saveTags(resource.tags.filter(value => value !== tag))} />)}<TagAddButton label="Choose tags" disabled={savingTags} onClick={() => setPickerOpen(true)} /></dd></dl>
      <section aria-label="Skill files"><h3>Files</h3>
        {nodes ? <FileTree nodes={nodes} /> : failed ? <p>Unable to load files. <button type="button" className="library-files-retry" onClick={() => setAttempt(value => value + 1)}>Retry</button></p> : <p role="status">Loading files…</p>}
      </section>
    </div>
    {pickerOpen && <TagPicker availableTags={availableTags} selectedTags={resource.tags} onApply={tags => void saveTags(tags)} onClose={() => setPickerOpen(false)} />}
    {error && <OperationErrorModal error={error} onClose={() => setError(null)} />}
  </div>
}
