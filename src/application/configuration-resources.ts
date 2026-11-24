import type { LibraryResource } from '../contracts/library'
import type { ProjectFile, ProjectLock } from '../contracts/project-write'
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
    input: native.map(({ status: _status, symlink: _symlink, managed: _managed, skillMetrics: _metrics, linkedToLibrary: _linked, directlyLinkedToLibrary: _directlyLinked, target: _target, ...draft }) => draft),
  }
}

export function nativeResourcePresentation(row: ExistingProjectResource, requestedMode?: SkillWriteMode) {
  // 仅 Existing 链接允许切换为副本。 / Only Existing links allow switching to a copy.
  const fixedLink = row.symlink && row.status !== 'existing'
  const mode: SkillWriteMode = fixedLink ? 'symlink' : requestedMode ?? (row.symlink ? 'symlink' : 'copy')
  return {
    mode,
    modeDisabled: row.action === 'remove' || fixedLink || row.status === 'modified' && row.action !== 'library',
    linkOnApply: row.action !== 'remove' && row.status !== 'modified' && row.symlink && mode === 'symlink' && !row.directlyLinkedToLibrary,
  }
}

export function nextNativeResourceAction(row: ExistingProjectResource, fromPicker = false): ExistingResourceDraft['action'] {
  if (fromPicker && row.status === 'modified' && row.action !== 'library') return 'library'
  return row.action === 'remove' ? 'retain' : 'remove'
}

export interface SkippedConfigurationResource {
  resourceId: string
  name: string
  kind: string
  reason: 'missing' | 'readOnly' | 'invalidReference' | 'readFailed'
  path?: string
  readReason?: string
  field?: string | null
}

export function configurationLockSelection(resources: readonly LibraryResource[], lock: ProjectLock | null, modifiedIds: ReadonlySet<string>, files?: readonly ProjectFile[]): GatewayResult<{ selection: LibraryResource[]; skippedCount: number; skippedResources: SkippedConfigurationResource[] }> {
  const selection: LibraryResource[] = []
  const skippedResources: SkippedConfigurationResource[] = []
  if (!lock) return { ok: true, value: { selection, skippedCount: skippedResources.length, skippedResources } }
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
    if (!resource || resource.access === 'readOnly' || resource.kind === 'preset') {
      skippedResources.push({ resourceId: reference.resourceId, name: resource?.name ?? reference.resourceId, kind: reference.resourceId.split('/')[0], reason: !resource ? 'missing' : resource.access === 'readOnly' ? 'readOnly' : 'invalidReference', path: resource?.path })
    } else {
      const output = resource.kind === 'skill' ? lock.outputs.find(output => output.path.endsWith('/' + reference.resourceId.slice('skill/'.length))) : undefined
      const nativePath = resource.kind === 'mcp' ? lock.outputs.find(output => output.entries?.some(entry => entry.resourceId === resource.id))?.path : output?.path
      selection.push({ ...resource, previewPath: nativePath, modified: modifiedIds.has(resource.id), ...(resource.kind === 'skill' ? { skillMode: output?.mode ?? 'copy', previewPath: output?.path, previewTarget: files?.find(file => file.path === output?.path)?.directTarget } : {}) })
    }
  }
  return { ok: true, value: { selection, skippedCount: skippedResources.length, skippedResources } }
}

// 未纳管项保留发现顺序，其余项保留选择顺序；删除草稿不重排。 / Keep discovery order before selection order, including removal drafts.
export function configurationEditRows<T extends { id: string }>(native: readonly ExistingProjectResource[], selected: readonly T[]): Array<{ native: ExistingProjectResource; selected?: never } | { native?: never; selected: T }> {
  const rows: Array<{ native: ExistingProjectResource; selected?: never } | { native?: never; selected: T }> = []
  const seen = new Set<string>()
  for (const row of native) if (!row.managed && !seen.has(row.resourceId)) { seen.add(row.resourceId); rows.push({ native: row }) }
  for (const row of selected) if (!seen.has(row.id)) { seen.add(row.id); rows.push({ selected: row }) }
  return rows
}
