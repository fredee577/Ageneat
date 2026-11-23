import { validateResourceText } from '../domain/resource-text'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { PresetDefinition, SavePresetRequest } from '../contracts/preset'
import type { SkillWriteMode } from '../contracts/project-write'
import { executableAgentIds } from '../domain/agent'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { GatewayResult } from './ports/native-gateway'
import { presetReferences } from './preset-workflow'

export interface PresetEditorDraft { name: string; note: string; selectedIds: string[]; skillModes: Record<string, SkillWriteMode> }
export interface PresetEditorServices {
  load(): Promise<GatewayResult<LibraryCatalog>>
  owner(resources: readonly LibraryResource[]): PresetDefinition['agentId'] | null
  save(draft: PresetEditorDraft, current?: LibraryResource): Promise<GatewayResult<LibraryResource>>
}
const invalid = (reason: string, resourceId = ''): GatewayResult<never> => ({ ok: false, error: { code: 'preconditionFailed', params: { reason, resourceId } } })
export function presetDraft(resource?: LibraryResource): PresetEditorDraft {
  return { name: resource?.preset?.name ?? '', note: resource?.preset?.note ?? '', selectedIds: [...(resource?.preset?.resources ?? [])].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity)).map(ref => ref.resourceId), skillModes: { ...resource?.preset?.skillModes } }
}
export function presetCopyName(name: string, catalog: LibraryCatalog): string {
  const names = new Set(catalog.resources.filter(item => item.kind === 'preset').map(item => item.name.toLocaleLowerCase()))
  const base = name.trim().slice(0, 90) || 'Preset'
  let index = 1, candidate: string
  do { candidate = `${base}-${String(index++).padStart(2, '0')}` } while (names.has(candidate.toLocaleLowerCase()))
  return candidate
}
export function createPresetEditorServices(adapters: AdapterRegistry, read: PresetEditorServices['load'], write: (request: SavePresetRequest) => Promise<GatewayResult<LibraryResource>>): PresetEditorServices {
  const owner: PresetEditorServices['owner'] = resources => {
    const plugins = resources.filter(item => item.kind === 'plugin')
    if (!plugins.length) return 'all'
    return executableAgentIds.find(id => plugins.every(item => adapters.get(id)?.supportsLibraryResource?.(item))) ?? null
  }
  return { load: read, owner, async save(draft, current) {
    try {
      const result = await read()
      if (!result.ok) return result
      const catalog = result.value
      const name = draft.name.trim(), note = draft.note.trim()
      const validation = validateResourceText('name', draft.name) ?? validateResourceText('note', draft.note)
      if (validation) return { ok: false, error: validation }
      if (current && (!current.preset || !current.checksum)) return invalid('stalePreset')
      const selection: LibraryResource[] = []
      for (const id of draft.selectedIds) {
        const resource = catalog.resources.find(item => item.id === id)
        if (!resource) return invalid('missingResource', id)
        selection.push(resource)
      }
      const retainedReadonly = selection.filter(item => item.access === 'readOnly' && current?.preset?.resources.some(ref => ref.resourceId === item.id))
      const retainedIds = new Set(retainedReadonly.map(item => item.id))
      const refs = presetReferences(selection.filter(item => !retainedIds.has(item.id)))
      if (!refs.ok) return refs
      refs.value.push(...(current?.preset?.resources.filter(ref => retainedIds.has(ref.resourceId)) ?? []))
      const agentId = owner(selection)
      if (!agentId) return invalid('incompatibleResource')
      const skillModes = Object.fromEntries(selection.filter(item => item.kind === 'skill' && draft.skillModes[item.id]).map(item => [item.id, draft.skillModes[item.id]]))
      const base = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80).replace(/-$/g, '')
      const ids = new Set(catalog.resources.map(item => item.id))
      let slug = base, index = 1
      while (!slug || ids.has(`preset/${slug}`)) slug = `${base || 'preset'}-${String(index++).padStart(2, '0')}`
      // 编辑保持身份及并发校验；另存为仅创建新实体。 / Preserve identity and concurrency checks on edit; save-as only creates a new entity.
      return await write({ preset: { resourceId: current?.id ?? `preset/${slug}`, type: 'preset', name, note, agentId, resources: refs.value, skillModes }, expectedChecksum: current?.checksum ?? null })
    } catch { return invalid('saveFailed') }
  } }
}
