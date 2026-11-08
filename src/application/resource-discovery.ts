import { emptyResourcePolicies, isReadOnlyNativeResource } from './resource-policy'
import type { ResourcePolicies } from '../contracts/resource-policy'
import type { AutoImportRequest, AutoImportScan } from '../contracts/project-auto-import'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { AgentId } from '../domain/agent'
import type { AutoImportRules } from './project-auto-import'
import type { GatewayResult } from './ports/native-gateway'

export interface ResourceDiscoveryGateway {
  scan(request: AutoImportRequest, lockOnly?: boolean): Promise<GatewayResult<AutoImportScan>>
  readMetrics?(request: AutoImportRequest, paths: string[]): Promise<GatewayResult<Record<string, import('../contracts/library').SkillDisplayMetrics>>>
  readLibrary(): Promise<GatewayResult<LibraryCatalog>>
}
export type ResourceDiscovery = ReturnType<typeof createResourceDiscovery>

// 发现只缓存目录身份；纳管后单独刷新 Lock，不重新遍历或比较内容。 / Cache identities; refresh ownership separately without rescanning or comparing contents.
export function createResourceDiscovery(gateway: ResourceDiscoveryGateway, rulesFor: (agent: AgentId) => AutoImportRules | undefined, policies: ResourcePolicies = emptyResourcePolicies, userScope = false) {
  const metrics = new Map<string, Promise<GatewayResult<Record<string, import('../contracts/library').SkillDisplayMetrics>>>>()
  const comparisons = new Map<string, Promise<GatewayResult<LibraryResource[]>>>()
  const cache = new Map<string, Promise<GatewayResult<AutoImportScan>>>()
  const key = (path: string, agent: AgentId) => JSON.stringify([agent, path])
  const request = (path: string, agentId: AgentId) => {
    const rules = rulesFor(agentId)
    return rules ? { path, agentId, ...rules.paths } : undefined
  }
  function scan(path: string, agent: AgentId) {
    const id = key(path, agent)
    let pending = cache.get(id)
    if (!pending) {
      const input = request(path, agent)
      pending = input ? gateway.scan(input) : Promise.resolve({ ok: true as const, value: { skills: [], files: [], issues: [] } })
      cache.set(id, pending)
    }
    return pending
  }
  return {
    scan,
    async withMetrics(path: string, agent: AgentId, resources: LibraryResource[]): Promise<LibraryResource[]> {
      const input = request(path, agent)
      const paths = resources.filter(row => row.kind === 'skill').map(row => row.previewPath ?? row.path).filter((path): path is string => Boolean(path))
      if (!input || !paths.length || !gateway.readMetrics) return resources
      const id = key(path, agent)
      let pending = metrics.get(id)
      if (!pending) {
        pending = gateway.readMetrics(input, paths).catch(() => ({ ok: false as const, error: { code: 'operationFailed' as const, params: {} } }))
        metrics.set(id, pending)
      }
      const result = await pending
      return resources.map(row => ({ ...row, skillDisplayMetrics: result.ok ? result.value[row.previewPath ?? row.path ?? ''] : undefined }))
    },
    async updateLinks(path: string, agent: AgentId, changes: import('../contracts/auto-relink').RelinkedSkill[]) {
      const pending = cache.get(key(path, agent))
      if (!pending || !changes.length) return
      const result = await pending
      if (!result.ok || cache.get(key(path, agent)) !== pending) return
      for (const change of changes) {
        const row = result.value.skills.find(row => row.path === change.path)
        if (row) row.target = change.target
        result.value.resolvedPaths ??= {}
        result.value.linkTargets ??= {}
        result.value.directTargets ??= {}
        if (change.directTarget) result.value.directTargets[change.path] = change.directTarget
        result.value.resolvedPaths[change.path] = change.resolvedPath
        result.value.linkTargets[change.path] = change.linkTarget
      }
      metrics.delete(key(path, agent))
      for (const id of comparisons.keys()) if (id.startsWith(key(path, agent) + ':')) comparisons.delete(id)
    },
    async ownership(path: string, agent: AgentId) {
      const input = request(path, agent)
      return input ? gateway.scan(input, true) : scan(path, agent)
    },
    invalidate(path?: string, agent?: AgentId) {
      if (path !== undefined && agent) { cache.delete(key(path, agent)); metrics.delete(key(path, agent)); for (const id of comparisons.keys()) if (id.startsWith(key(path, agent) + ':')) comparisons.delete(id) }
      else { cache.clear(); comparisons.clear(); metrics.clear() }
    },
    compare(path: string, agent: AgentId, baseline: unknown, read: () => Promise<GatewayResult<LibraryResource[]>>) {
      const id = key(path, agent) + ':' + JSON.stringify(baseline)
      let pending = comparisons.get(id)
      if (!pending) { pending = read(); comparisons.set(id, pending) }
      return pending
    },
    async load(path: string, agent: AgentId): Promise<GatewayResult<LibraryResource[]>> {
      const found = await scan(path, agent)
      if (!found.ok) return found
      const input = request(path, agent)
      const [ownership, catalog] = await Promise.all([input ? gateway.scan(input, true) : Promise.resolve(found), gateway.readLibrary()])
      if (!ownership.ok) return ownership
      if (!catalog.ok) return catalog
      const lock = ownership.value.lock
      const candidates = rulesFor(agent)?.discover({ ...found.value, lock: null }).candidates ?? []
      const seen = new Set<string>()
      const resources = candidates.filter(row => !row.error && !seen.has(row.resourceId) && Boolean(seen.add(row.resourceId))).map(row => {
        const library = catalog.value.resources.find(item => item.id === row.resourceId)
        const managed = Boolean(lock?.resources.some(item => item.resourceId === row.resourceId) || lock?.outputs.some(output => (output.path === row.path || (row.kind === 'skill' && found.value.resolvedPaths?.[row.path] !== undefined && found.value.resolvedPaths[row.path] === found.value.resolvedPaths[output.path])) && (row.kind === 'skill' || output.ownedKeys?.includes(row.name) || output.entries?.some(entry => entry.resourceId === row.resourceId))))
        return { ...(userScope && isReadOnlyNativeResource(agent, row.kind, row.name, policies) ? { access: 'readOnly' as const } : {}), id: row.resourceId, kind: row.kind, name: row.name, description: '', path: row.path, tags: [], estimatedTokens: 0,
          previewPath: row.path, previewTarget: found.value.directTargets?.[row.path],
          ...(row.kind === 'skill' ? { skillMode: row.target ? 'symlink' as const : 'copy' as const } : {}),
          discovery: { managed, status: library ? 'inLibrary' as const : 'notInLibrary' as const, resolvedPath: found.value.resolvedPaths?.[row.path] },
        }
      })
      return { ok: true, value: resources }
    },
  }
}

// 仅向仍可读取的发现项叠加差异，失效项不从 Lock 重新生成。 / Overlay differences only on readable discoveries; never resurrect missing lock entries.
export function overlayDiscoveredResources(discovered: LibraryResource[], inspected: LibraryResource[]): LibraryResource[] {
  return discovered.map(resource => {
    const checked = inspected.find(item => item.id === resource.id)
    return checked ? { ...resource, modified: checked.modified, skillMetrics: checked.skillMetrics ?? resource.skillMetrics } : resource
  })
}
