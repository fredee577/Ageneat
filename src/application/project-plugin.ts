import type { ResourcePolicies } from '../contracts/resource-policy'
import { emptyResourcePolicies, isReadOnlyNativeResource } from './resource-policy'
import type { AgentId } from '../domain/agent'
import type { ProjectPlugin, ProjectPluginWrite } from '../contracts/project-plugin'
import type { ProjectFile } from '../contracts/project-write'
import type { GatewayResult } from './ports/native-gateway'
import type { AdapterRegistry } from './ports/adapter-registry'
export function createProjectPluginServices(adapters: AdapterRegistry, inspect: (path: string, agent: AgentId) => Promise<GatewayResult<ProjectFile[]>>, write: (request: ProjectPluginWrite) => Promise<GatewayResult<void>>, policies: ResourcePolicies = emptyResourcePolicies) {
  return {
    async loadProjectPlugins(path: string, agent: AgentId): Promise<GatewayResult<ProjectPlugin[]>> {
      try {
        const adapter = adapters.get(agent)
        if (!adapter?.projectPlugins) return { ok: true, value: [] }
        const result = await inspect(path, agent)
        return result.ok ? { ok: true, value: adapter.projectPlugins(result.value).filter(plugin => !isReadOnlyNativeResource(agent, 'plugin', plugin.identifier, policies)) } : result
      } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
    async setProjectPluginEnabled(path: string, agent: AgentId, plugin: ProjectPlugin, enabled: boolean): Promise<GatewayResult<void>> {
      try {
        if (isReadOnlyNativeResource(agent, 'plugin', plugin.identifier, policies)) return { ok: false, error: { code: 'preconditionFailed', params: { reason: 'readOnlyResource' } } }
        const adapter = adapters.get(agent)
        if (!adapter?.toggleProjectPlugin || plugin.enabled === null) return { ok: false, error: { code: 'unsupported', params: {} } }
        const result = await inspect(path, agent)
        if (!result.ok) return result
        const file = result.value.find(file => file.path === plugin.filePath)
        if (!file || file.hash !== plugin.hash) return { ok: false, error: { code: 'preconditionFailed', params: {} } }
        return await write({ path, agentId: agent, identifier: plugin.identifier, enabled, expectedHash: plugin.hash, file: adapter.toggleProjectPlugin(file, plugin.identifier, enabled) })
      } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
  }
}
