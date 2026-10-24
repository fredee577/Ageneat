import type { LibraryResource } from '../contracts/library'
import type { ProjectLock } from '../contracts/project-write'
import type { GatewayResult } from './ports/native-gateway'
import type { ExistingProjectResource, ExistingResourceDraft } from '../contracts/project-existing'
import type { SkillWriteMode } from '../contracts/project-write'

// 三个作用域共享纳管边界：差异内容默认保留，明确替换才使用 Library。 / All scopes preserve differing native content unless explicitly replaced.
export function configurationResourceDrafts(rows: readonly ExistingProjectResource[], actions: Readonly<Record<string, ExistingResourceDraft['action']>> = {}) {
  const native = rows.filter(row => !row.managed).map(row => ({ ...row, action: actions[row.resourceId] ?? 'retain' as const }))
  return {
    native,
    nativeIds: new Set(native.map(row => row.resourceId)),
    adopted: native.filter(row => row.action === 'library' || row.action === 'retain' && row.status !== 'modified'),
    input: native.map(({ status: _status, symlink: _symlink, managed: _managed, skillMetrics: _metrics, linkedToLibrary: _linked, ...draft }) => draft),
  }
}

export function nativeResourcePresentation(row: ExistingProjectResource, requestedMode?: SkillWriteMode) {
  const mode: SkillWriteMode = row.symlink ? 'symlink' : requestedMode ?? 'copy'
  return {
    mode,
    modeDisabled: row.action === 'remove' || row.symlink || row.status === 'modified' && row.action !== 'library',
    linkOnApply: row.action !== 'remove' && row.status !== 'modified' && row.symlink && !row.linkedToLibrary,
  }
}

export function nextNativeResourceAction(row: ExistingProjectResource, fromPicker = false): ExistingResourceDraft['action'] {
  if (fromPicker && row.status === 'modified' && row.action !== 'library') return 'library'
  return row.action === 'remove' ? 'retain' : 'remove'
}

export function configurationLockSelection(resources: readonly LibraryResource[], lock: ProjectLock | null, modifiedIds: ReadonlySet<string>): GatewayResult<{ selection: LibraryResource[]; skippedCount: number }> {
  const selection: LibraryResource[] = []
  let skippedCount = 0
  if (!lock) return { ok: true, value: { selection, skippedCount } }
  const seen = new Set<string>()
  const orders = new Set<number>()
  for (const reference of lock.resources) {
    const instruction = reference.resourceId.startsWith('instruction/')
    if (seen.has(reference.resourceId) || instruction && (!Number.isInteger(reference.order) || reference.order! < 0 || orders.has(reference.order!))) return { ok: false, error: { code: 'invalidRequest', params: {} } }
    seen.add(reference.resourceId)
    if (instruction) orders.add(reference.order!)
  }
  for (const reference of [...lock.resources].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))) {
    const resource = resources.find((entry) => entry.id === reference.resourceId)
    if (!resource || resource.access === 'readOnly' || resource.kind === 'preset' || (resource.kind === 'plugin' && reference.version && reference.version !== resource.version)) {
      skippedCount += 1
    } else {
      const output = resource.kind === 'skill' ? lock.outputs.find(output => output.path.endsWith('/' + reference.resourceId.slice('skill/'.length))) : undefined
      const nativePath = resource.kind === 'mcp' ? lock.outputs.find(output => output.entries?.some(entry => entry.resourceId === resource.id))?.path : output?.path
      selection.push({ ...resource, previewPath: nativePath, modified: modifiedIds.has(resource.id), ...(resource.kind === 'skill' ? { skillMode: output?.mode ?? 'copy', previewPath: output?.path, previewTarget: output?.target } : {}) })
    }
  }
  return { ok: true, value: { selection, skippedCount } }
}
