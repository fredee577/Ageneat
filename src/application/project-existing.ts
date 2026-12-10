import { managesResource } from './agent-capabilities'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { GatewayResult } from './ports/native-gateway'
import type { AgentId } from '../domain/agent'
import type { ExistingProjectResource, ProjectResourceInspection } from '../contracts/project-existing'
import type { ResourcePolicies } from '../contracts/resource-policy'
import { isReadOnlyNativeResource } from './resource-policy'

export function createExistingProjectServices(adapters: AdapterRegistry, inspect: (path: string, agent: AgentId) => Promise<GatewayResult<ProjectResourceInspection>>, policies: ResourcePolicies, scope: import('../contracts/project-write').ConfigurationScope = 'project') {
  async function loadExistingProjectInspection(path: string, agent: AgentId): Promise<GatewayResult<{ rows: ExistingProjectResource[]; inspection?: ProjectResourceInspection }>> {
    try {
      const adapter = adapters.get(agent)
      if (!adapter?.existingProjectResources) return { ok: true, value: { rows: [] } }
      const result = await inspect(path, agent)
      if (!result.ok) return result
      return { ok: true, value: { inspection: result.value, rows: adapter.existingProjectResources(result.value, scope).filter(r => managesResource(adapters, agent, scope, r.kind) && (scope !== 'user' || !isReadOnlyNativeResource(agent, r.kind, r.name, policies))) } }
    } catch (error) { return { ok: false, error: typeof error === 'object' && error !== null && 'code' in error ? error as import('../contracts/app-error').AppError : { code: 'operationFailed', params: { reason: 'readFailed' } } } }
  }
  return {
    loadExistingProjectInspection,
    async loadExistingProjectResources(path: string, agent: AgentId): Promise<GatewayResult<ExistingProjectResource[]>> {
      const result = await loadExistingProjectInspection(path, agent)
      return result.ok ? { ok: true, value: result.value.rows } : result
    },
  }
}
