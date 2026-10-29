import { executableAgentIds, type ExecutableAgentId } from '../domain/agent'
import type { ApiKeySummary } from '../contracts/api-key-registry'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { GatewayResult } from './ports/native-gateway'

export interface LibraryBrowserItem { apiKey?: ApiKeySummary; access?: 'managed' | 'readOnly'; id: string; agentId?: ExecutableAgentId; kind: string; name: string; tags: string[]; description: string; path?: string; skillMetrics?: import('../contracts/library').SkillMetrics; preset?: import('../contracts/preset').PresetDefinition; presetResources?: LibraryResource[] }
export interface LibraryPinSettings {
  load: () => Promise<GatewayResult<import('../contracts/ui-state').LibraryUiState>>
  set: (id: string, pinned: boolean) => Promise<GatewayResult<import('../contracts/ui-state').LibraryUiState>>
}

export function orderPinnedResources<T extends { id: string }>(items: readonly T[], pinnedResourceIds: readonly string[]): T[] {
  const pinned = new Set(pinnedResourceIds)
  return [...items].sort((a, b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id)))
}

export interface LibraryBrowserData { usage?: import('../contracts/resource-usage').ResourceUsage; items: LibraryBrowserItem[]; unavailableCount: number }

// 单次加载合并两种来源，筛选与展示不再访问文件。
export async function loadLibraryBrowser(readLibrary: () => Promise<GatewayResult<LibraryCatalog>>, readKeys: () => Promise<GatewayResult<ApiKeySummary[]>>): Promise<GatewayResult<LibraryBrowserData>> {
  try {
    const [library, keys] = await Promise.all([readLibrary(), readKeys()])
    if (!library.ok) return library
    if (!keys.ok) return keys
    return { ok: true, value: { unavailableCount: library.value.unavailableCount, items: [
      ...library.value.resources.map(({ access, id, kind, name, tags, description, path, skillMetrics, preset }) => ({ access, id, agentId: kind === 'preset' ? preset?.agentId : kind === 'plugin' ? executableAgentIds.find(agent => agent === id.split('/')[1]) : undefined, kind, name, tags, description, path, skillMetrics, preset, presetResources: preset ? resolvePresetResources(preset, library.value) : undefined })),
      ...keys.value.map(key => ({ id: `apiKey/${key.recordId}`, kind: 'apiKey', name: key.displayName, tags: [], description: [key.providerId, key.note].filter(Boolean).join(' · '), apiKey: { recordId: key.recordId, displayName: key.displayName, providerId: key.providerId, serviceId: key.serviceId, maskedValue: key.maskedValue, note: key.note, usages: key.usages } })),
    ] } }
  } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
}

export function filterLibraryBrowser(items: readonly LibraryBrowserItem[], kind: string, tag: string, query: string, pinnedResourceIds: readonly string[] = []): LibraryBrowserItem[] {
  const search = query.trim().toLocaleLowerCase()
  return orderPinnedResources(items.filter(item => item.kind === kind && (!tag || item.tags.includes(tag))
    && (!search || [item.name, item.description, ...item.tags].some(value => value.toLocaleLowerCase().includes(search)))), pinnedResourceIds)
}

// 展示复用本次目录，仅解析已有引用，不扫描或写入配置。 / Resolve existing references from this load without scanning or writing configuration.
export function resolvePresetResources(preset: import('../contracts/preset').PresetDefinition, catalog: LibraryCatalog): LibraryResource[] {
  const resources = new Map(catalog.resources.map(resource => [resource.id, resource]))
  const seen = new Set<string>()
  return [...preset.resources].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).flatMap(reference => {
    const resource = resources.get(reference.resourceId)
    if (!resource || resource.kind === 'preset' || seen.has(resource.id)) return []
    seen.add(resource.id)
    return [resource]
  })
}

export async function saveLibraryResourceTags(resource: LibraryBrowserItem, tags: string[], write: (request: import('../contracts/library').SaveLibraryTagsRequest) => Promise<GatewayResult<string[]>>): Promise<GatewayResult<string[]>> {
  if (resource.access === 'readOnly') return { ok: false, error: { code: 'preconditionFailed', params: { reason: 'readOnlyResource' } } }
  if (!['skill', 'plugin'].includes(resource.kind) || !resource.path) return { ok: false, error: { code: 'invalidRequest', params: {} } }
  try {
    return await write({ resourceId: resource.id, path: resource.path, expectedTags: resource.tags, tags: [...new Set(tags.map(tag => tag.trim()).filter(Boolean))] })
  } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
}
