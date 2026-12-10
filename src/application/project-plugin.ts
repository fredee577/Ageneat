import { managesResource } from './agent-capabilities'
import type { ResourcePolicies } from '../contracts/resource-policy'
import { emptyResourcePolicies, isReadOnlyNativeResource } from './resource-policy'
import type { AgentId } from '../domain/agent'
import type { ProjectPlugin, ProjectPluginWrite } from '../contracts/project-plugin'
import type { ProjectFile } from '../contracts/project-write'
import type { GatewayResult } from './ports/native-gateway'
import type { AdapterRegistry } from './ports/adapter-registry'
export function createProjectPluginServices(adapters: AdapterRegistry, inspect: (path: string, agent: AgentId) => Promise<GatewayResult<ProjectFile[]>>, write: (request: ProjectPluginWrite) => Promise<GatewayResult<void>>, policies: ResourcePolicies = emptyResourcePolicies, readLock?: (path: string, agent: AgentId) => Promise<GatewayResult<import('../contracts/project-write').ProjectLock | null>>, readHome?: (agent: AgentId) => Promise<string>) {
  return {
    async loadExistingProjectPlugins(path: string, agent: AgentId): Promise<GatewayResult<ProjectPlugin[]>> {
      if (!readLock) return { ok: false, error: { code: 'unsupported', params: {} } }
      try {
        const adapter = adapters.get(agent)
        if (!managesResource(adapters, agent, 'project', 'plugin') || !adapter?.projectPlugins) return { ok: true, value: [] }
        const lock = await readLock(path, agent)
        if (!lock.ok) return lock
        const files = await inspect(path, agent)
        if (!files.ok) return files
        const managed = new Set(adapter.managedProjectPluginIdentifiers?.(lock.value) ?? [])
        return { ok: true, value: adapter.projectPlugins(files.value, { projectPath: path, home: await readHome?.(agent) }).map(plugin => ({ ...plugin, managed: managed.has(plugin.identifier) })) }
      } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
    async loadProjectPlugins(path: string, agent: AgentId): Promise<GatewayResult<ProjectPlugin[]>> {
      try {
        const adapter = adapters.get(agent)
        if (!managesResource(adapters, agent, 'project', 'plugin') || !adapter?.projectPlugins) return { ok: true, value: [] }
        const lock = readLock ? await readLock(path, agent) : undefined
        if (lock && !lock.ok) return lock
        const result = await inspect(path, agent)
        if (!result.ok) return result
        // Overview 与 Edit 使用同一完整标识判断 Lock 归属。 / Overview and Edit resolve lock ownership with the same full identity.
        const managed = lock?.ok ? new Set(adapter.managedProjectPluginIdentifiers?.(lock.value) ?? []) : undefined
        return { ok: true, value: adapter.projectPlugins(result.value, { projectPath: path, home: await readHome?.(agent) }).map(plugin => ({ ...plugin, ...(managed ? { managed: managed.has(plugin.identifier) } : {}) })) }
      } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
    async setProjectPluginEnabled(path: string, agent: AgentId, plugin: ProjectPlugin, enabled: boolean): Promise<GatewayResult<void>> {
      try {
        const adapter = adapters.get(agent)
        if (!managesResource(adapters, agent, 'project', 'plugin') || !adapter?.toggleProjectPlugin || plugin.enabled === null) return { ok: false, error: { code: 'unsupported', params: {} } }
        const result = await inspect(path, agent)
        if (!result.ok) return result
        const file = result.value.find(file => file.path === plugin.filePath)
        if (!file || file.hash !== plugin.hash) return { ok: false, error: { code: 'preconditionFailed', params: {} } }
        return await write({ path, agentId: agent, identifier: plugin.identifier, enabled, expectedHash: plugin.hash, file: adapter.toggleProjectPlugin(file, plugin.identifier, enabled, { projectPath: path, home: await readHome?.(agent) }) })
      } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
  }
}
