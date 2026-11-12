import type { LibraryBrowserItem } from './library-browser'
import type { ResourceCopyRequest, ResourceCopyResult } from '../contracts/resource-copy'
import type { GatewayResult } from './ports/native-gateway'
export function nextResourceCopyName(name: string, items: readonly LibraryBrowserItem[], kind: 'skill' | 'mcp' = 'skill'): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || kind
  const occupied = new Set(items.filter(item => item.kind === kind).flatMap(item => [item.name, item.id.slice(kind.length + 1)]))
  // 为递增后缀预留长度，确保默认名称也满足校验。 / Reserve suffix space so generated names remain valid.
  for (let index = kind === 'mcp' ? 1 : 2; ; index++) {
    const suffix = `-${String(index).padStart(2, '0')}`
    const candidate = `${base.slice(0, 128 - suffix.length).replace(/-+$/g, '')}${suffix}`
    if (!occupied.has(candidate)) return candidate
  }
}
export function resourceCopyNameError(name: string, items: readonly LibraryBrowserItem[], kind: 'skill' | 'mcp' = 'skill'): string | undefined {
  if (!name.trim()) return `Enter a ${kind === 'mcp' ? 'MCP' : 'Skill'} name.`
  if (name.length > 128) return 'Use no more than 128 characters.'
  if (/[A-Z]/.test(name)) return 'Use lowercase letters; uppercase letters are not allowed.'
  if (/\s/.test(name)) return 'Spaces are not allowed. Use hyphens instead.'
  if (/[^a-z0-9-]/.test(name)) return 'Only lowercase letters, numbers, and hyphens (-) are allowed.'
  if (/^-|-$/.test(name)) return 'The name cannot start or end with a hyphen.'
  if (name.includes('--')) return 'Use single hyphens; consecutive hyphens are not allowed.'
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) return 'This name is reserved by Windows. Choose another name.'
  if (items.some(item => item.kind === kind && (item.name === name || item.id === `${kind}/${name}`))) return `A ${kind === 'mcp' ? 'MCP' : 'Skill'} with this name already exists.`
}
export async function copyLibraryResource(resource: LibraryBrowserItem, name: string, write: (request: ResourceCopyRequest) => Promise<GatewayResult<ResourceCopyResult>>): Promise<GatewayResult<ResourceCopyResult>> {
  if ((resource.kind !== 'skill' && resource.kind !== 'mcp') || resource.access === 'readOnly' || !resource.path || resourceCopyNameError(name, [], resource.kind)) return { ok: false, error: { code: 'invalidRequest', params: {} } }
  return write({ resourceId: resource.id, path: resource.path, name })
}
