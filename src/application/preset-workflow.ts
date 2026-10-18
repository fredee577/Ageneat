import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { PresetDefinition, PresetResourceReference, SavePresetRequest } from '../contracts/preset'
import type { AgentId, ExecutableAgentId } from '../domain/agent'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { GatewayResult } from './ports/native-gateway'

export interface PreparedPreset {
  pluginIdentifiers?: string[]
  resource: LibraryResource
  catalog: LibraryCatalog
  selection: LibraryResource[]
  versionChanges: Array<{ name: string; saved: string; current: string }>
}

export interface PresetSaveInput {
  agentId: AgentId
  selectedIds: string[]
  name: string
  description?: string
  current?: LibraryResource
}

function invalid(reason: string, resourceId = ''): GatewayResult<never> {
  return { ok: false, error: { code: 'preconditionFailed', params: { reason, resourceId } } }
}

export function presetReferences(selection: readonly LibraryResource[]): GatewayResult<PresetResourceReference[]> {
  if (!selection.length) return invalid('emptySelection')
  if (new Set(selection.map((resource) => resource.id)).size !== selection.length) return invalid('duplicateResource')
  let order = 0
  const references: PresetResourceReference[] = []
  for (const resource of selection) {
    if (resource.kind === 'preset') return invalid('nestedPreset', resource.id)
    references.push({ resourceId: resource.id, ...(resource.kind === 'instruction' ? { order: order++ } : {}), ...(resource.kind === 'plugin' && resource.version ? { version: resource.version } : {}) })
  }
  return { ok: true, value: references }
}

export function validatePresetSelection(preset: PresetDefinition, catalog: LibraryCatalog): GatewayResult<Pick<PreparedPreset, 'selection' | 'versionChanges'>> {
  if (!preset.resources.length) return invalid('emptySelection')
  const seen = new Set<string>()
  const orders = new Set<number>()
  const selection: Array<{ resource: LibraryResource; order?: number }> = []
  const versionChanges: PreparedPreset['versionChanges'] = []
  for (const reference of preset.resources) {
    const resource = catalog.resources.find((item) => item.id === reference.resourceId)
    if (!resource) return invalid('missingResource', reference.resourceId)
    if (resource.kind === 'preset') return invalid('nestedPreset', reference.resourceId)
    if (seen.has(resource.id)) return invalid('duplicateResource', resource.id)
    seen.add(resource.id)
    if (resource.kind === 'instruction') {
      if (!Number.isSafeInteger(reference.order) || reference.order! < 0 || orders.has(reference.order!)) return invalid('invalidOrder', resource.id)
      orders.add(reference.order!)
    } else if (reference.order !== undefined) return invalid('invalidOrder', resource.id)
    if (resource.kind === 'plugin') {
      if (reference.version !== undefined && (!reference.version.trim() || reference.version.length > 200)) return invalid('invalidVersion', resource.id)
      if (reference.version && resource.version && reference.version !== resource.version) versionChanges.push({ name: resource.name, saved: reference.version, current: resource.version })
    } else if (reference.version !== undefined) return invalid('invalidVersion', resource.id)
    selection.push({ resource, order: reference.order })
  }
  selection.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))
  return { ok: true, value: { selection: selection.map((item) => item.resource), versionChanges } }
}

function selectionSignature(agentId: string, references: PresetResourceReference[]): string {
  const instructions = references.filter((item) => item.order !== undefined).sort((a, b) => a.order! - b.order!).map((item) => item.resourceId)
  const others = references.filter((item) => item.order === undefined).map((item) => [item.resourceId, item.version ?? '']).sort((a, b) => a[0].localeCompare(b[0]))
  return JSON.stringify([agentId, instructions, others])
}

export function isPresetModified(current: LibraryResource | null, agentId: AgentId | null, selection: readonly LibraryResource[]): boolean {
  if (!current?.preset || !agentId) return false
  const references = presetReferences(selection)
  if (!references.ok) return true
  // 缺失版本不表示配置被修改；只比较双方已知的版本。 / Missing versions do not mark edits; compare versions known on both sides.
  const knownVersions = new Set(references.value.filter((item) => item.version && current.preset!.resources.some((saved) => saved.resourceId === item.resourceId && saved.version)).map((item) => item.resourceId))
  const comparable = (items: PresetResourceReference[]) => items.map((item) => knownVersions.has(item.resourceId) ? item : { ...item, version: undefined })
  return selectionSignature(agentId, comparable(references.value)) !== selectionSignature(current.preset.agentId, comparable(current.preset.resources))
}

export async function preparePreset(
  id: string,
  adapters: AdapterRegistry,
  read: () => Promise<GatewayResult<LibraryCatalog>>,
): Promise<GatewayResult<PreparedPreset>> {
  try {
    const result = await read()
    if (!result.ok) return result
    const resource = result.value.resources.find((item) => item.id === id && item.kind === 'preset')
    if (!resource?.preset) return invalid('missingPreset', id)
    const adapter = adapters.get(resource.preset.agentId)
    if (!adapter?.supportsLibraryResource) return invalid('unsupportedAgent')
    const catalog = { ...result.value, resources: result.value.resources.filter((item) => adapter.supportsLibraryResource!(item)) }
    const validation = validatePresetSelection(resource.preset, catalog)
    if (!validation.ok) return validation
    return { ok: true, value: { resource, catalog, ...validation.value } }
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
  const description = input.current?.preset ? input.current.preset.description : input.description?.trim()
  if (!name || name.length > 100 || (description?.length ?? 0) > 2000) return invalid('invalidName')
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
    const slug = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80).replace(/-$/g, '') || `preset-${crypto.randomUUID()}`
    return await write({
      preset: {
        resourceId: input.current?.id ?? `preset/${slug}`, type: 'preset', name,
        ...(description ? { description } : {}), agentId: input.agentId as ExecutableAgentId, resources: references.value,
      },
      expectedChecksum: input.current?.checksum ?? null,
    })
  } catch { return invalid('saveFailed') }
}

export function mergeSavedPreset(catalog: LibraryCatalog, saved: LibraryResource): LibraryCatalog {
  const versions = new Map(saved.preset?.resources.filter((reference) => reference.resourceId.startsWith('plugin/')).map((reference) => [reference.resourceId, reference.version]))
  return { ...catalog, resources: [...catalog.resources.filter((resource) => resource.id !== saved.id).map((resource) =>
    resource.kind === 'plugin' && versions.has(resource.id) ? { ...resource, version: versions.get(resource.id) } : resource), saved] }
}
