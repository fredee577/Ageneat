import type { AutoManageCandidate } from '../contracts/project-auto-manage'
import type { AgentId } from '../domain/agent'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'
import type { ResourcePolicies } from '../contracts/resource-policy'
import { resolveResourcePolicy } from './resource-policy'

export function createProjectAutoManage(registry: AdapterRegistry, gateway: Pick<NativeGateway, 'autoManageProject'> & { inspectProjectResources(path: string, agentId: AgentId): Promise<GatewayResult<import('../contracts/project-existing').ProjectResourceInspection>> }, policies: ResourcePolicies, enabled: () => boolean, options?: { scope: 'user'; shared?: { skillRoot: string; inspect: (inspection: import('../contracts/project-existing').ProjectResourceInspection) => import('../contracts/project-existing').ExistingProjectResource[] } }) {
  const pending = new Map<string, Promise<GatewayResult<number>>>()
  async function run(path: string, agentId: AgentId): Promise<GatewayResult<number>> {
    try {
      if (!enabled()) return { ok: true, value: 0 }
      const adapter = registry.get(agentId)
      const shared = agentId === 'agentsSharedSkills' ? options?.shared : undefined
      const paths = options ? adapter?.userImportPaths : adapter?.projectImportPaths
      if ((!shared && (!adapter?.existingProjectResources || !paths)) || !gateway.autoManageProject) return { ok: true, value: 0 }
      const inspection = await gateway.inspectProjectResources(path, agentId)
      if (!inspection.ok) return inspection
      if (!enabled()) return { ok: true, value: 0 }
      const unowned = { ...inspection.value, unmanagedOnly: true }
      const candidates: AutoManageCandidate[] = (shared ? shared.inspect(unowned) : adapter!.existingProjectResources!(unowned, options ? 'user' : 'project')).filter(resource => {
        const policy = resolveResourcePolicy({ agentId, scope: options ? 'user' : 'project', kind: resource.kind, resourceId: `${resource.kind}:${resource.name}` }, policies)
        return !resource.managed && (resource.status === 'existing' || resource.status === 'modified') && policy.scan && policy.access !== 'readOnly'
          && (resource.kind !== 'skill' || resource.path === `${shared?.skillRoot ?? paths!.skillRoot}/${resource.name}` && (!resource.symlink || resource.linkedToLibrary))
      }).map(({ kind, name, path, expectedHash, contentHash, resourceId }) => ({ kind, name, path, expectedHash, contentHash, resourceId, action: 'retain' as const }))
      const managedPlugins = new Set(adapter?.managedProjectPluginIdentifiers?.(inspection.value.lock) ?? [])
      for (const plugin of (!options ? adapter?.projectPlugins?.(inspection.value.files) : []) ?? []) {
        if (plugin.enabled === null || managedPlugins.has(plugin.identifier)) continue
        const policy = resolveResourcePolicy({ agentId, scope: options ? 'user' : 'project', kind: 'plugin', resourceId: `plugin:${plugin.identifier}` }, policies)
        if (!policy.scan || policy.access === 'readOnly') continue
        const matches = inspection.value.resources.filter(resource => {
          if (resource.kind !== 'plugin' || !resource.resourceId.startsWith(`plugin/${agentId}/`)) return false
          const bytes = resource.files.find(file => file.path === 'resource-meta.json')?.bytes
          if (!bytes) return false
          try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes))).spec?.identifier === plugin.identifier } catch { return false }
        })
        if (matches.length !== 1 || inspection.value.lock?.resources.some(resource => resource.resourceId === matches[0].resourceId)) continue
        candidates.push({ kind: 'plugin', name: plugin.identifier, path: plugin.filePath, expectedHash: plugin.hash, resourceId: matches[0].resourceId, action: 'retain' })
      }
      if (!candidates.length || !enabled()) return { ok: true, value: 0 }
      return await gateway.autoManageProject({ path, agentId, candidates })
    } catch { return { ok: false, error: { code: 'operationFailed', params: { reason: 'autoManageFailed' } } } }
  }
  return { run(path: string, agentId: AgentId) {
    const key = JSON.stringify([agentId, path])
    let operation = pending.get(key)
    if (!operation) { operation = run(path, agentId).finally(() => pending.delete(key)); pending.set(key, operation) }
    return operation
  } }
}
