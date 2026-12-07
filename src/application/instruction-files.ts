import type { GatewayResult } from './ports/native-gateway'
import { validateResourceText } from '../domain/resource-text'
import type { InstructionType, InstructionTarget } from '../contracts/instruction-type'
import type { InstructionFileDraft, InstructionBlock, ProjectFile, ConfigurationScope, ProjectSnapshot } from '../contracts/project-write'

// 选目录前的草稿与真实文件合并，保留模块分组和原文。 / Merge pending drafts with actual files, preserving groups and original content.
export function mergePendingInstructionFiles(sources: readonly ProjectFile[], pending: readonly InstructionFileDraft[]): InstructionFileDraft[] {
  const loaded = createInstructionFiles(sources)
  return [...loaded.map(file => {
    const draft = pending.find(item => item.path === file.path)
    return draft ? { ...file, removed: draft.removed, blocks: [...file.blocks, ...draft.blocks.filter(block => block.kind === 'resource')] } : file
  }), ...pending.filter(file => !loaded.some(item => item.path === file.path))]
}

export function instructionTargetMatches(path: string, target: InstructionTarget): boolean {
  if (!path || path.includes('\\') || /[\x00-\x1f\x7f]/u.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) return false
  if (target.kind === 'file') return path === target.path || Boolean(target.compatiblePaths?.includes(path))
  const relative = path.startsWith(`${target.path}/`) ? path.slice(target.path.length + 1) : ''
  return Boolean(relative && relative.endsWith(target.extension) && (target.allowSubdirectories || !relative.includes('/')))
}

export function createInstructionFiles(files: readonly ProjectFile[]): InstructionFileDraft[] {
  return files.map(file => ({ path: file.path, expectedHash: file.hash, removed: false, blocks: file.hash === null ? [] : [{ kind: 'existing', path: file.path, expectedHash: file.hash }] }))
}

export function reconcileInstructionModules(files: readonly InstructionFileDraft[], resourceIds: readonly string[], latestPath?: string): InstructionFileDraft[] {
  const selected = new Set(resourceIds)
  const next = files.map(file => ({ ...file, blocks: file.blocks.filter(block => block.kind === 'existing' || selected.has(block.resourceId)) }))
  const assigned = new Set(next.flatMap(file => file.blocks.flatMap(block => block.kind === 'resource' ? [block.resourceId] : [])))
  const additions = resourceIds.filter(id => !assigned.has(id))
  const target = next.find(file => file.path === latestPath && !file.removed)
    ?? (latestPath ? [...next].reverse().find(file => !file.removed && file.expectedHash === null) : undefined)
    ?? next.find(file => !file.removed) ?? (additions.length ? next[0] : undefined)
  if (target && additions.length) { target.removed = false; target.blocks.push(...additions.map(resourceId => ({ kind: 'resource' as const, resourceId }))) }
  return next
}

export function moveInstructionBlock(files: readonly InstructionFileDraft[], fromPath: string, fromIndex: number, toPath: string, toIndex: number): InstructionFileDraft[] {
  const from = files.find(file => file.path === fromPath), to = files.find(file => file.path === toPath)
  if (!from || !to || from.removed || to.removed || !from.blocks[fromIndex]) return [...files]
  const next = files.map(file => ({ ...file, blocks: [...file.blocks] }))
  const source = next.find(file => file.path === fromPath)!, target = next.find(file => file.path === toPath)!
  const [block] = source.blocks.splice(fromIndex, 1)
  target.blocks.splice(Math.max(0, toIndex - (source === target && fromIndex < toIndex ? 1 : 0)), 0, block)
  return next
}

export function nextInstructionPath(root: string, files: readonly InstructionFileDraft[]): string {
  let index = 1
  while (files.some(file => file.path.toLocaleLowerCase() === `${root}/rules${index === 1 ? '' : `-${index}`}.md`.toLocaleLowerCase())) index++
  return `${root}/rules${index === 1 ? '' : `-${index}`}.md`
}

// 原内容保持字节对应的文本；拼接只在内容块之间增加分隔。 / Preserve original text, adding separators only between blocks.
export function composeInstructionFile(snapshot: ProjectSnapshot, blocks: readonly InstructionBlock[]): number[] {
  const decode = (bytes: number[] | null | undefined) => new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes ?? []))
  let body = ''
  for (const block of blocks) {
    let text: string
    if (block.kind === 'existing') {
      const file = snapshot.files.find(file => file.path === block.path)
      if (!file || file.hash !== block.expectedHash) throw { code: 'preconditionFailed', params: { reason: 'previewExpired', path: block.path } }
      text = decode(file.bytes)
    } else {
      const resource = snapshot.resources.find(resource => resource.resourceId === block.resourceId && resource.kind === 'instruction')
      if (!resource) throw { code: 'invalidRequest', params: {} }
      text = decode(resource.files[0]?.bytes).replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, '').trim()
      if (text) text += '\n'
    }
    if (!text) continue
    body += `${body ? body.endsWith('\n') ? '\n' : '\n\n' : ''}${text}`
  }
  return [...new TextEncoder().encode(body)]
}

export function planInstructionFiles(snapshot: ProjectSnapshot, types: readonly InstructionType[], scope: ConfigurationScope, write: (path: string, bytes: number[] | null) => void): void {
  const files = snapshot.input.instructionFiles ?? []
  const paths = new Set<string>(), blocks = new Set<string>()
  for (const draft of files) {
    if (paths.has(draft.path.toLocaleLowerCase()) || !types.some(type => type.targets[scope] && instructionTargetMatches(draft.path, type.targets[scope]!)) && draft.path !== snapshot.input.instruction?.path) throw { code: 'invalidRequest', params: {} }
    paths.add(draft.path.toLocaleLowerCase())
    const current = snapshot.files.find(file => file.path === draft.path)
    if (!current || current.hash !== draft.expectedHash) throw { code: 'preconditionFailed', params: { reason: 'previewExpired', path: draft.path } }
    if (!draft.removed) for (const block of draft.blocks) {
      const id = block.kind === 'existing' ? `existing:${block.path}` : `resource:${block.resourceId}`
      if (blocks.has(id)) throw { code: 'invalidRequest', params: {} }
      blocks.add(id)
      if (block.kind === 'existing' && !files.some(file => file.path === block.path && file.expectedHash === block.expectedHash)) throw { code: 'invalidRequest', params: {} }
    }
    if (draft.expectedHash === null && (draft.removed || !draft.blocks.length && draft.path === snapshot.input.instruction?.path)) continue
    write(draft.path, draft.removed ? null : composeInstructionFile(snapshot, draft.blocks))
  }
}

export function renameInstructionFile(files: readonly InstructionFileDraft[], original: string, value: string): GatewayResult<{ files: InstructionFileDraft[]; path: string }> {
  const validation = validateResourceText('name', value)
  if (validation) return { ok: false, error: validation }
  const file = files.find(file => file.path === original)
  if (!file || file.removed) return { ok: false, error: { code: 'invalidRequest', params: {} } }
  const base = value.trim().replace(/\.md$/iu, '')
  const invalid = [...new Set(base.match(/[<>:"/\\|?*]/gu) ?? [])]
  if (invalid.length || /[. ]$/u.test(base) || base.startsWith('.') || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(base)) return { ok: false, error: { code: 'invalidRequest', params: { reason: 'invalidFileName', characters: invalid.join(' ') } } }
  if (!base) return { ok: false, error: { code: 'invalidRequest', params: { reason: 'nameRequired' } } }
  const path = `${original.slice(0, original.lastIndexOf('/'))}/${base}.md`
  if (path !== original && path.toLowerCase() === original.toLowerCase() || files.some(other => other !== file && other.path.toLowerCase() === path.toLowerCase())) return { ok: false, error: { code: 'invalidRequest', params: { reason: 'duplicateName' } } }
  if (path === original) return { ok: true, value: { files: [...files], path } }
  const next = files.map(other => other === file ? { ...file, path, expectedHash: null } : other)
  // 旧路径保留删除意图及原文基准；新路径必须为空，防止覆盖其他文件。 / Retain the old baseline and deletion; the new path must be absent.
  if (file.expectedHash !== null) next.push({ ...file, removed: true, blocks: [] })
  return { ok: true, value: { files: next, path } }
}
