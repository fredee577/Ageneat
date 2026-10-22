import type { LibraryBrowserItem } from './library-browser'
import type { SkillCopyRequest, SkillCopyResult } from '../contracts/skill-copy'
import type { GatewayResult } from './ports/native-gateway'
export function nextSkillCopyName(name: string, items: readonly LibraryBrowserItem[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'skill'
  const occupied = new Set(items.filter(item => item.kind === 'skill').flatMap(item => [item.name, item.id.slice(6)]))
  // 为递增后缀预留长度，确保默认名称也满足校验。 / Reserve suffix space so generated names remain valid.
  for (let index = 2; ; index++) {
    const suffix = `-${String(index).padStart(2, '0')}`
    const candidate = `${base.slice(0, 128 - suffix.length).replace(/-+$/g, '')}${suffix}`
    if (!occupied.has(candidate)) return candidate
  }
}
export function skillCopyNameError(name: string, items: readonly LibraryBrowserItem[]): string | undefined {
  if (!name.trim()) return 'Enter a Skill name.'
  if (name.length > 128) return 'Use no more than 128 characters.'
  if (/[A-Z]/.test(name)) return 'Use lowercase letters; uppercase letters are not allowed.'
  if (/\s/.test(name)) return 'Spaces are not allowed. Use hyphens instead.'
  if (/[^a-z0-9-]/.test(name)) return 'Only lowercase letters, numbers, and hyphens (-) are allowed.'
  if (/^-|-$/.test(name)) return 'The name cannot start or end with a hyphen.'
  if (name.includes('--')) return 'Use single hyphens; consecutive hyphens are not allowed.'
  if (items.some(item => item.kind === 'skill' && (item.name === name || item.id === `skill/${name}`))) return 'A Skill with this name already exists.'
}
export async function copyLibrarySkill(resource: LibraryBrowserItem, name: string, write: (request: SkillCopyRequest) => Promise<GatewayResult<SkillCopyResult>>): Promise<GatewayResult<SkillCopyResult>> {
  if (resource.kind !== 'skill' || resource.access === 'readOnly' || !resource.path || skillCopyNameError(name, [])) return { ok: false, error: { code: 'invalidRequest', params: {} } }
  return write({ resourceId: resource.id, path: resource.path, name })
}
