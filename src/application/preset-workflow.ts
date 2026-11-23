import { validateResourceText } from '../domain/resource-text'
import { presetAgent, presetSupportsAgent } from '../domain/preset-scope'
import { resolvePluginLibraryIdentity, type ReadPluginSource } from './plugin-library-identity'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { PresetDefinition, PresetResourceReference, SavePresetRequest } from '../contracts/preset'
import type { AgentId, ExecutableAgentId } from '../domain/agent'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { GatewayResult } from './ports/native-gateway'

export interface PreparedPreset {
  skippedReadonly?: LibraryResource[]
  agentId?: ExecutableAgentId
  pluginIdentifiers?: string[]
  resource: LibraryResource
  catalog: LibraryCatalog
  selection: LibraryResource[]
}

export interface PresetSaveInput {
  agentId: AgentId
  selectedIds: string[]
  name: string
  note?: string
  skillModes?: PresetDefinition['skillModes']
  current?: LibraryResource
}

function invalid(reason: string, resourceId = ''): GatewayResult<never> {
  return { ok: false, error: { code: 'preconditionFailed', params: { reason, resourceId } } }
}

export function presetReferences(selection: readonly LibraryResource[]): GatewayResult<PresetResourceReference[]> {
  if (new Set(selection.map((resource) => resource.id)).size !== selection.length) return invalid('duplicateResource')
  let order = 0
  const references: PresetResourceReference[] = []
  for (const resource of selection) {
    if (resource.access === 'readOnly') return invalid('readOnlyResource', resource.id)
    if (resource.kind === 'preset') return invalid('nestedPreset', resource.id)
    references.push({ resourceId: resource.id, ...(resource.kind === 'instruction' ? { order: order++ } : {}) })
  }
  return { ok: true, value: references }
}

export function validatePresetSelection(preset: PresetDefinition, catalog: LibraryCatalog): GatewayResult<Pick<PreparedPreset, 'selection'>> {
  const seen = new Set<string>()
  const orders = new Set<number>()
  const selection: Array<{ resource: LibraryResource; order?: number }> = []
  for (const reference of preset.resources) {
    const resource = catalog.resources.find((item) => item.id === reference.resourceId)
    if (!resource) return invalid('missingResource', reference.resourceId)
    if (resource.access === 'readOnly') return invalid('readOnlyResource', resource.id)
    if (resource.kind === 'preset') return invalid('nestedPreset', reference.resourceId)
    if (seen.has(resource.id)) return invalid('duplicateResource', resource.id)
    seen.add(resource.id)
    if (resource.kind === 'instruction') {
      if (!Number.isSafeInteger(reference.order) || reference.order! < 0 || orders.has(reference.order!)) return invalid('invalidOrder', resource.id)
      orders.add(reference.order!)
    } else if (reference.order !== undefined) return invalid('invalidOrder', resource.id)
    if (resource.kind !== 'plugin' && reference.version !== undefined) return invalid('invalidVersion', resource.id)
    selection.push({ resource, order: reference.order })
  }
  selection.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))
  return { ok: true, value: { selection: selection.map((item) => item.resource) } }
}

function selectionSignature(agentId: string, references: PresetResourceReference[]): string {
  const instructions = references.filter((item) => item.order !== undefined).sort((a, b) => a.order! - b.order!).map((item) => item.resourceId)
  const others = references.filter((item) => item.order === undefined).map((item) => item.resourceId).sort()
  return JSON.stringify([agentId, instructions, others])
}

export function isPresetModified(current: LibraryResource | null, agentId: AgentId | null, selection: readonly LibraryResource[]): boolean {
  if (!current?.preset || !agentId) return false
  const references = presetReferences(selection)
  if (!references.ok) return true
  if (selection.some(item => item.kind === 'skill' && current.preset?.skillModes?.[item.id] && item.skillMode && current.preset.skillModes[item.id] !== item.skillMode)) return true
  return selectionSignature(references.value.some(ref => ref.resourceId.startsWith('plugin/')) ? agentId : 'all', references.value) !== selectionSignature(presetAgent(current.preset), current.preset.resources)
}

export async function preparePreset(
  id: string,
  adapters: AdapterRegistry,
  read: () => Promise<GatewayResult<LibraryCatalog>>,
  readPluginSource?: ReadPluginSource,
  targetAgentId?: AgentId,
): Promise<GatewayResult<PreparedPreset>> {
  try {
    const result = await read()
    if (!result.ok) return result
    const resource = result.value.resources.find((item) => item.id === id && item.kind === 'preset')
    if (!resource?.preset) return invalid('missingPreset', id)
    const owner = presetAgent(resource.preset)
    const target = targetAgentId ?? (owner === 'all' ? undefined : owner)
    if (!target || !presetSupportsAgent(resource.preset, target)) return invalid('unsupportedAgent')
    const adapter = adapters.get(target)
    if (!adapter?.supportsLibraryResource) return invalid('unsupportedAgent')
    for (const reference of resource.preset.resources) {
      const item = result.value.resources.find(item => item.id === reference.resourceId)
      if (!item) return invalid('missingResource', reference.resourceId)
      if (!adapter.supportsLibraryResource(item)) return invalid('incompatibleResource', reference.resourceId)
    }
    let catalog = { ...result.value, resources: result.value.resources.filter((item) => adapter.supportsLibraryResource!(item)) }
    if (readPluginSource) {
      const resolved = await resolvePluginLibraryIdentity(catalog, target, readPluginSource)
      if (!resolved.ok) return resolved
      catalog = resolved.value
    }
    const skippedReadonly = catalog.resources.filter(item => item.access === 'readOnly' && resource.preset!.resources.some(ref => ref.resourceId === item.id))
    const skippedIds = new Set(skippedReadonly.map(item => item.id))
    const validation = validatePresetSelection({ ...resource.preset, resources: resource.preset.resources.filter(ref => !skippedIds.has(ref.resourceId)) }, catalog)
    if (!validation.ok) return validation
    return { ok: true, value: { agentId: target as ExecutableAgentId, resource, catalog, skippedReadonly, ...validation.value } }
  } catch { return invalid('readFailed') }
}

export async function savePreset(
  input: PresetSaveInput,
  adapters: AdapterRegistry,
  read: () => Promise<GatewayResult<LibraryCatalog>>,
  write: (request: SavePresetRequest) => Promise<GatewayResult<LibraryResource>>,
): Promise<GatewayResult<LibraryResource>> {
  const adapter = adapters.get(input.agentId)
  if (!adapter?.supportsLibraryResource) return invalid('unsupportedAgent')
  const name = input.current?.preset?.name ?? input.name.trim()
  const note = input.current?.preset ? input.current.preset.note : input.note?.trim()
  const validation = validateResourceText('name', input.current?.preset?.name ?? input.name) ?? validateResourceText('note', (input.current?.preset ? input.current.preset.note : input.note) ?? '')
  if (validation) return { ok: false, error: validation }
  if (input.current && (!input.current.preset || !input.current.checksum)) return invalid('stalePreset')
  try {
    const catalog = await read()
    if (!catalog.ok) return catalog
    const selection: LibraryResource[] = []
    for (const id of input.selectedIds) {
      const resource = catalog.value.resources.find((item) => item.id === id)
      if (!resource || !adapter.supportsLibraryResource(resource)) return invalid('missingResource', id)
      selection.push(resource)
    }
    const references = presetReferences(selection)
    if (!references.ok) return references
    let slug = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80).replace(/-$/g, '')
    if (!slug && !input.current) {
      // 无英文名称时按序编号，归档资源同样占用编号。 / Number non-Latin names; archived resources also reserve their IDs.
      const ids = new Set(catalog.value.resources.map(resource => resource.id))
      let index = 1
      do { slug = `preset-${String(index++).padStart(2, '0')}` } while (ids.has(`preset/${slug}`))
    }
    return await write({
      preset: {
        resourceId: input.current?.id ?? `preset/${slug}`, type: 'preset', name,
        ...(note ? { note } : {}), agentId: references.value.some(ref => ref.resourceId.startsWith('plugin/')) ? input.agentId as ExecutableAgentId : 'all', resources: references.value, ...((input.skillModes ?? input.current?.preset?.skillModes) ? { skillModes: Object.fromEntries(Object.entries(input.skillModes ?? input.current?.preset?.skillModes ?? {}).filter(([id]) => references.value.some(ref => ref.resourceId === id))) } : {}),
      },
      expectedChecksum: input.current?.checksum ?? null,
    })
  } catch { return invalid('saveFailed') }
}

export function mergeSavedPreset(catalog: LibraryCatalog, saved: LibraryResource): LibraryCatalog {
  return { ...catalog, resources: [...catalog.resources.filter(resource => resource.id !== saved.id), saved] }
}
