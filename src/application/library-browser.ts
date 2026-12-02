import { validateResourceText } from '../domain/resource-text'
import { presetAgent } from '../domain/preset-scope'
import { executableAgentIds, type ExecutableAgentId } from '../domain/agent'
import type { ApiKeySummary } from '../contracts/api-key-registry'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { GatewayResult } from './ports/native-gateway'

export interface LibraryBrowserItem { note?: string; archivedAt?: string; checksum?: string; apiKey?: ApiKeySummary; access?: 'managed' | 'readOnly'; id: string; agentId?: ExecutableAgentId | 'all'; kind: string; name: string; tags: string[]; description: string; path?: string; skillMetrics?: import('../contracts/library').SkillMetrics; preset?: import('../contracts/preset').PresetDefinition; presetResources?: LibraryResource[] }
export interface LibraryPinSettings {
  setArchiveConfirmation?: (skip: boolean) => Promise<GatewayResult<import('../contracts/ui-state').LibraryUiState>>
  load: () => Promise<GatewayResult<import('../contracts/ui-state').LibraryUiState>>
  set: (id: string, pinned: boolean) => Promise<GatewayResult<import('../contracts/ui-state').LibraryUiState>>
}

export function orderPinnedResources<T extends { id: string }>(items: readonly T[], pinnedResourceIds: readonly string[]): T[] {
  const pinned = new Set(pinnedResourceIds)
  return [...items].sort((a, b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id)))
}

export interface LibraryBrowserData { issues?: LibraryCatalog['issues']; usage?: import('../contracts/resource-usage').ResourceUsage; items: LibraryBrowserItem[]; unavailableCount: number }

export async function loadLibraryBrowser(readLibrary: () => Promise<GatewayResult<LibraryCatalog>>, readKeys: () => Promise<GatewayResult<ApiKeySummary[]>>): Promise<GatewayResult<LibraryBrowserData>> {
  try {
    const [library, keys] = await Promise.all([readLibrary(), readKeys()])
    if (!library.ok) return library
    if (!keys.ok) return keys
    return { ok: true, value: { issues: library.value.issues, unavailableCount: library.value.unavailableCount, items: [
      ...library.value.resources.map(({ archivedAt, access, id, kind, name, tags, description, note, path, skillMetrics, checksum, preset }) => ({ archivedAt, access, id, agentId: kind === 'preset' ? preset && presetAgent(preset) : kind === 'plugin' ? executableAgentIds.find(agent => agent === id.split('/')[1]) : undefined, kind, name, tags, description, note, path, skillMetrics, checksum, preset, presetResources: preset ? resolvePresetResources(preset, library.value) : undefined })),
      ...keys.value.map(key => ({ archivedAt: library.value.archive?.entries[`apiKey/${key.recordId}`]?.archivedAt, id: `apiKey/${key.recordId}`, kind: 'apiKey', name: key.displayName, tags: [], description: [key.providerId, key.note].filter(Boolean).join(' · '), apiKey: { recordId: key.recordId, displayName: key.displayName, providerId: key.providerId, serviceId: key.serviceId, maskedValue: key.maskedValue, note: key.note, usages: key.usages } })),
    ] } }
  } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
}

export function filterLibraryBrowser(items: readonly LibraryBrowserItem[], kind: string, tag: string, query: string, pinnedResourceIds: readonly string[] = []): LibraryBrowserItem[] {
  const search = query.trim().toLocaleLowerCase()
  // 同组按显示名称自然排序，置顶优先；不受文件名或界面语言影响。 / Sort each pin group by display name naturally, independent of file names and UI language.
  const names = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
  return orderPinnedResources(items.filter(item => !item.archivedAt && item.kind === kind && (!tag || item.tags.includes(tag))
    && (!search || [item.name, item.description, item.note ?? '', ...item.tags].some(value => value.toLocaleLowerCase().includes(search)))).sort((a, b) => names.compare(a.name, b.name) || a.id.localeCompare(b.id)), pinnedResourceIds)
}

// 展示复用本次目录，仅解析已有引用，不扫描或写入配置。 / Resolve existing references from this load without scanning or writing configuration.
export function resolvePresetResources(preset: import('../contracts/preset').PresetDefinition, catalog: LibraryCatalog): LibraryResource[] {
  const resources = new Map(catalog.resources.map(resource => [resource.id, resource]))
  const seen = new Set<string>()
  return [...preset.resources].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).flatMap(reference => {
    const resource = resources.get(reference.resourceId)
    if (!resource || resource.kind === 'preset' || seen.has(resource.id)) return []
    seen.add(resource.id)
    return [resource.kind === 'skill' && preset.skillModes?.[resource.id] ? { ...resource, skillMode: preset.skillModes[resource.id] } : resource]
  })
}

export async function saveLibraryResourceTags(resource: LibraryBrowserItem, tags: string[], write: (request: import('../contracts/library').SaveLibraryTagsRequest) => Promise<GatewayResult<string[]>>): Promise<GatewayResult<string[]>> {
  if (resource.access === 'readOnly') return { ok: false, error: { code: 'preconditionFailed', params: { reason: 'readOnlyResource' } } }
  if (!['skill', 'plugin'].includes(resource.kind) || !resource.path) return { ok: false, error: { code: 'invalidRequest', params: {} } }
  try {
    return await write({ resourceId: resource.id, path: resource.path, expectedTags: resource.tags, tags: [...new Set(tags.map(tag => tag.trim()).filter(Boolean))] })
  } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
}

export async function removeLibraryEntry(resource: LibraryBrowserItem, remove: (resourceId: string) => Promise<GatewayResult<void>>): Promise<GatewayResult<void>> {
  if (!['preset', 'apiKey'].includes(resource.kind) || !resource.id.startsWith(`${resource.kind}/`) || resource.access === 'readOnly') return { ok: false, error: { code: 'invalidRequest', params: {} } }
  try { return await remove(resource.id) }
  catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
}

export async function updatePresetDetails(resource: LibraryBrowserItem, field: 'name' | 'note', value: string, write: (request: import('../contracts/preset').UpdatePresetDetailsRequest) => Promise<GatewayResult<LibraryResource>>): Promise<GatewayResult<LibraryResource>> {
  const validation = validateResourceText(field, value)
  if (validation) return { ok: false, error: validation }
  const text = value.trim()
  if (resource.kind !== 'preset' || !resource.checksum) return { ok: false, error: { code: 'invalidRequest', params: {} } }
  try { return await write({ resourceId: resource.id, expectedChecksum: resource.checksum, [field]: text }) }
  catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
}

export const libraryResourceKinds = ['preset', 'instruction', 'skill', 'plugin', 'mcp', 'apiKey'] as const

export function archivedLibraryItems(items: readonly LibraryBrowserItem[]): LibraryBrowserItem[] {
  const order: readonly string[] = libraryResourceKinds
  return items.filter(item => item.archivedAt).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.archivedAt!.localeCompare(a.archivedAt!))
}

export async function saveLibraryResourceNote(resource: LibraryBrowserItem, value: string, write: (request: import('../contracts/library').SaveLibraryNoteRequest) => Promise<GatewayResult<string>>): Promise<GatewayResult<string>> {
  const validation = validateResourceText('note', value)
  if (validation) return { ok: false, error: validation }
  const note = value.trim()
  if (resource.kind !== 'skill' || !resource.path || resource.access === 'readOnly') return { ok: false, error: { code: 'invalidRequest', params: {} } }
  try { return await write({ resourceId: resource.id, path: resource.path, expectedNote: resource.note ?? '', note }) }
  catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
}
