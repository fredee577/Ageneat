import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { InstructionBlock, InstructionFileDraft, ProjectFile, ConfigurationScope } from '../../contracts/project-write'
import type { InstructionType } from '../../contracts/instruction-type'
import type { LibraryResource } from '../../contracts/library'
import { instructionTargetMatches, moveInstructionBlock, nextInstructionPath, renameInstructionFile } from '../../application/instruction-files'
import { libraryPreview, nativeInstructionPreview } from '../../application/resource-preview'
import { EditableDetailField } from './editable-detail-field'
import { ReversibleRemove } from './reversible-remove'
import { EditResourcePreview } from './resource-preview-card'
import { ResourceStatus } from './configuration-resource-row'
import { Button } from './button'

import { estimateTokensFromBytes } from '../../domain/token-estimate'

const grip = new URL('../../../asset/grip-vertical.svg', import.meta.url).href

export function InstructionFileEditor({ files, sources, resources, types, scope, busy, selectedPath, onChange, onLatest, onRemoveResource }: {
  files: InstructionFileDraft[]; sources: readonly ProjectFile[]; resources: readonly LibraryResource[]; types: readonly InstructionType[];
  scope: ConfigurationScope; busy: boolean; selectedPath?: string; onChange: (files: InstructionFileDraft[]) => void; onLatest: (path: string, previousPath?: string) => void; onRemoveResource: (id: string) => void;
}) {
  const { t } = useTranslation()
  const root = useRef<HTMLDivElement>(null)
  const dragging = useRef<{ path: string; index: number; x: number; y: number; active: boolean } | null>(null)
  const [dragSource, setDragSource] = useState<string | null>(null)
  const [drop, setDrop] = useState<string | null>(null)
  // 改名产生的旧路径仅参与执行，不作为可恢复文件展示。 / Rename cleanup paths are execution-only, not restorable rows.
  const [renameCleanupPaths, setRenameCleanupPaths] = useState<ReadonlySet<string>>(() => new Set())
  const blockTokens = (block: InstructionBlock): number | undefined => {
    if (block.kind === 'resource') return resources.find(resource => resource.id === block.resourceId)?.estimatedTokens
    const bytes = sources.find(source => source.path === block.path)?.bytes
    return bytes ? estimateTokensFromBytes(bytes.length) : undefined
  }
  const tokenLabel = (tokens: number | undefined) => tokens === undefined ? '—' : `≈ ${tokens.toLocaleString()} tokens`
  const selectedFile = files.find(file => !file.removed && file.path === selectedPath)
    ?? (selectedPath ? [...files].reverse().find(file => !file.removed && file.expectedHash === null) : undefined)
    ?? files.find(file => !file.removed)
  const selectFile = (path: string) => {
    // 固定已选模块的归属，再切换新增目标。 / Persist current assignments before changing the insertion target.
    onChange(files)
    onLatest(path)
  }
  const extra = types.filter(type => type.id !== 'main' && type.targets[scope])
  const commitRemove = (path: string) => { onChange(files.map(file => file.path === path ? { ...file, removed: !file.removed } : file)) }
  const clearDrag = () => { dragging.current = null; setDrop(null); setDragSource(null) }
  const findDrop = (x: number, y: number) => {
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-instruction-drop-path]')
    if (!element || !root.current?.contains(element)) return null
    const path = element.dataset.instructionDropPath!
    const index = Number(element.dataset.instructionDropIndex)
    const bounds = element.getBoundingClientRect()
    return { path, index: index + (element.dataset.instructionDropRow && y > bounds.top + bounds.height / 2 ? 1 : 0) }
  }
  // 使用指针捕获避开桌面文件拖放拦截。Pointer capture avoids native desktop file-drop interception.
  const movePointer = (event: React.PointerEvent<HTMLButtonElement>) => {
    const source = dragging.current
    if (!source || busy) return
    if (!source.active && Math.hypot(event.clientX - source.x, event.clientY - source.y) < 5) return
    source.active = true
    setDragSource(`${source.path}:${source.index}`)
    const target = findDrop(event.clientX, event.clientY)
    setDrop(target ? `${target.path}:${target.index}` : null)
  }
  const finishPointer = (event: React.PointerEvent<HTMLButtonElement>) => {
    const source = dragging.current
    const target = findDrop(event.clientX, event.clientY)
    if (!busy && source?.active && target) onChange(moveInstructionBlock(files, source.path, source.index, target.path, target.index))
    clearDrag()
  }
  const dropProps = (path: string, index: number, row = false) => ({
    'data-instruction-drop-path': path,
    'data-instruction-drop-index': index,
    'data-instruction-drop-row': row ? 'true' : undefined,
  })
  return <div ref={root} className={`instruction-file-editor${dragSource ? ' is-dragging' : ''}`} onKeyDown={event => { if (event.key === 'Escape' && dragging.current) { event.preventDefault(); event.stopPropagation(); clearDrag() } }}>
    {files.filter(file => !renameCleanupPaths.has(file.path)).map(file => {
      const tokens = file.blocks.map(blockTokens)
      const totalTokens = tokens.every(value => value !== undefined) ? tokens.reduce<number>((sum, value) => sum + (value ?? 0), 0) : undefined
      const name = file.path.split('/').at(-1)!
      const target = extra.map(type => type.targets[scope]!).find(target => target.kind === 'directory' && instructionTargetMatches(file.path, target))
      return <div key={file.path} className="project-instruction-tree">
        <div className={`project-preview-resource project-instruction-tree__main${selectedFile === file ? ' is-selected' : ''}${file.removed ? ' is-removed' : ''}`} {...(!file.removed ? dropProps(file.path, 0) : {})} onClick={event => {
          if (!busy && !file.removed && !(event.target as Element).closest('button, input, form')) selectFile(file.path)
        }}>
          <button type="button" className="instruction-file-editor__select" aria-label={name} aria-pressed={selectedFile === file} disabled={busy || file.removed} onClick={() => selectFile(file.path)} />
          <div className="instruction-file-editor__heading">
          <ReversibleRemove removed={file.removed} disabled={busy} name={name} onToggle={() => commitRemove(file.path)}>{!file.removed && target?.kind === 'directory' ? null : <span>{name}</span>}</ReversibleRemove>
          {!file.removed && target?.kind === 'directory' && <dl className="instruction-file-editor__rename"><EditableDetailField label={t('instructionFiles.fileName')} editLabel={t('instructionFiles.rename')} value={name} editValue={name.replace(/\.md$/iu, '')} required className="instruction-file-editor__name" update={busy ? undefined : async (value): Promise<import('../../application/ports/native-gateway').GatewayResult<string>> => {
            const result = renameInstructionFile(files, file.path, value)
            if (!result.ok) return result
            if (file.expectedHash !== null && result.value.path !== file.path) setRenameCleanupPaths(paths => new Set([...paths, file.path]))
            onChange(result.value.files)
            onLatest(result.value.path, file.path)
            return { ok: true, value: result.value.path.split('/').at(-1)! }
          }} /></dl>}
          </div>
          <span className="instruction-file-editor__tokens"><span className="instruction-file-editor__total-label">{t('instructionFiles.total')}</span>{tokenLabel(file.removed ? 0 : totalTokens)}</span>
        </div>
        {!file.removed && <ul className="project-instruction-tree__modules" {...dropProps(file.path, file.blocks.length)}>
          {file.blocks.map((block, index) => {
            const resource = block.kind === 'resource' ? resources.find(resource => resource.id === block.resourceId) : undefined
            const label = block.kind === 'existing' ? t('newProject.originalPrompt') : resource?.name ?? block.resourceId
            return <li key={block.kind === 'existing' ? block.path : block.resourceId} className={`${drop === `${file.path}:${index}` ? 'is-drop-target' : ''}${dragSource === `${file.path}:${index}` ? ' is-drag-source' : ''}`} {...dropProps(file.path, index, true)}>
              <ReversibleRemove removed={false} disabled={busy} name={label} onToggle={() => {
                if (block.kind === 'resource') onRemoveResource(block.resourceId)
                onChange(files.map(item => item === file ? { ...file, blocks: file.blocks.filter((_, i) => i !== index) } : item))
              }}><button className="instruction-file-editor__grip overview-icon" type="button" disabled={busy} aria-label={t('instructionFiles.move', { name: label })} title={t('instructionFiles.dragHint')} onPointerDown={event => {
                if (busy || !event.isPrimary || event.button !== 0) return
                event.preventDefault()
                event.currentTarget.focus()
                dragging.current = { path: file.path, index, x: event.clientX, y: event.clientY, active: false }
                event.currentTarget.setPointerCapture(event.pointerId)
              }} onPointerMove={movePointer} onPointerUp={finishPointer} onPointerCancel={clearDrag} onLostPointerCapture={clearDrag} onDragStart={event => event.preventDefault()} onKeyDown={event => {
                if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
                event.preventDefault()
                onChange(moveInstructionBlock(files, file.path, index, file.path, event.key === 'ArrowUp' ? Math.max(0, index - 1) : Math.min(file.blocks.length, index + 2)))
              }}><img src={grip} alt="" draggable={false} /></button>
                <EditResourcePreview item={block.kind === 'existing' ? nativeInstructionPreview(label, block.path, sources.find(source => source.path === block.path)) : resource ? libraryPreview(resource) : { name: label, kind: 'instruction' }} />
                <ResourceStatus status={block.kind === 'existing' ? 'existing' : 'new'} kind="instruction" />
              </ReversibleRemove>
              <span className="instruction-file-editor__tokens">{tokenLabel(tokens[index])}</span>
            </li>
          })}
          <li className={`instruction-file-editor__drop-end${drop === `${file.path}:${file.blocks.length}` ? ' is-drop-target' : ''}`} {...dropProps(file.path, file.blocks.length)}>{!file.blocks.length && <span>{t('instructionFiles.dropHere')}</span>}</li>
        </ul>}
      </div>
    })}
    {extra.length > 0 && <div className="instruction-file-editor__add-actions">{extra.map(type => { const target = type.targets[scope]!; const full = target.kind === 'file' && files.some(file => file.path === target.path); return <Button key={type.id} className="instruction-file-editor__add" disabled={busy || full} onClick={() => {
      const path = target.kind === 'file' ? target.path : nextInstructionPath(target.path, files)
      onChange([...files, { path, expectedHash: null, removed: false, blocks: [] }]); onLatest(path)
    }}>{t('instructionFiles.add', { name: target.kind === 'directory' ? 'rules.md' : target.path.split('/').at(-1) })}</Button> })}</div>}
  </div>
}
