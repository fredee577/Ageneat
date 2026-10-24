import type { AdapterRegistry } from './ports/adapter-registry'
import type { GatewayResult } from './ports/native-gateway'
import type { AgentId } from '../domain/agent'
import type { ExistingProjectResource, ProjectResourceInspection } from '../contracts/project-existing'
import type { ResourcePolicies } from '../contracts/resource-policy'
import { isReadOnlyNativeResource } from './resource-policy'

export function createExistingProjectServices(adapters: AdapterRegistry, inspect: (path: string, agent: AgentId) => Promise<GatewayResult<ProjectResourceInspection>>, policies: ResourcePolicies, scope: import('../contracts/project-write').ConfigurationScope = 'project') {
  return {
    async loadExistingProjectResources(path: string, agent: AgentId): Promise<GatewayResult<ExistingProjectResource[]>> {
    try {
      const adapter = adapters.get(agent)
      if (!adapter?.existingProjectResources) return { ok: true, value: [] }
      const result = await inspect(path, agent)
      if (!result.ok) return result
      return { ok: true, value: adapter.existingProjectResources(result.value, scope).filter(r => !isReadOnlyNativeResource(agent, r.kind, r.name, policies)) }
    } catch (error) { return { ok: false, error: typeof error === 'object' && error !== null && 'code' in error ? error as import('../contracts/app-error').AppError : { code: 'operationFailed', params: { reason: 'readFailed' } } } }
    },
  }
}
