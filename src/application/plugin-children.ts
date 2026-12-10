import type { PluginScope, PluginChildren, PluginChild } from '../contracts/plugin-children'
import type { ProjectPlugin } from '../contracts/project-plugin'
import type { ProjectFile } from '../contracts/project-write'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import { isReadOnlyNativeResource, emptyResourcePolicies } from './resource-policy'
import type { ResourcePolicies } from '../contracts/resource-policy'

export interface PluginChildrenServices {
  load(scope: PluginScope, plugin: ProjectPlugin): Promise<GatewayResult<PluginChildren>>
  setEnabled(scope: PluginScope, plugin: ProjectPlugin, enabled: boolean): Promise<GatewayResult<PluginChildren>>
  toggle(scope: PluginScope, plugin: ProjectPlugin, child: PluginChild, enabled: boolean): Promise<GatewayResult<PluginChildren>>
}
export function createPluginChildrenServices(adapters: AdapterRegistry, gateway: NativeGateway, policies: ResourcePolicies = emptyResourcePolicies): PluginChildrenServices {
  const writing = new Set<string>()
  const scopeKey = (scope: PluginScope) => JSON.stringify([scope.agentId, scope.projectPath ?? ''])
  const inspect = async (scope: PluginScope, plugin: ProjectPlugin) => {
    const adapter = adapters.get(scope.agentId)?.pluginChildren
    if (adapters.resourceCapability && !adapters.resourceCapability(scope.agentId, scope.projectPath ? 'project' : 'user', 'plugin')?.children) throw { code: 'unsupported', params: {} }
    if (!adapter || plugin.resourceType !== 'package' || plugin.enabled === null || !gateway.readPluginInventory || !gateway.readUserPluginConfiguration) throw { code: 'unsupported', params: {} }
    const user = await gateway.readUserPluginConfiguration(scope.agentId)
    if (!user.ok) throw user.error
    let file: ProjectFile | undefined = user.value.file
    if (scope.projectPath) {
      if (!gateway.inspectConfiguration) throw { code: 'unsupported', params: {} }
      const result = await gateway.inspectConfiguration(scope.projectPath, scope.agentId, 'project', false)
      if (!result.ok) throw result.error
      file = result.value.find(file => file.path === plugin.filePath)
    }
    if (!file || file.hash !== plugin.hash) throw { code: 'preconditionFailed', params: {} }
    const inventory = await gateway.readPluginInventory({ ...scope, path: adapter.source(plugin.identifier, user.value.home, scope.projectPath) })
    if (!inventory.ok) throw inventory.error
    return { adapter, file, inventory: inventory.value, data: adapter.read(file, plugin, inventory.value) }
  }
  const verify = async (scope: PluginScope, plugin: ProjectPlugin, expected: ProjectFile): Promise<GatewayResult<PluginChildren>> => {
    const result = scope.projectPath
      ? await gateway.inspectConfiguration!(scope.projectPath, scope.agentId, 'project', false)
      : await gateway.readUserPluginConfiguration!(scope.agentId).then(result => result.ok ? { ok: true as const, value: [result.value.file] } : result)
    if (!result.ok) return result
    const saved = result.value.find(file => file.path === expected.path)
    if (!saved?.hash || !saved.bytes || !expected.bytes || saved.bytes.length !== expected.bytes.length || saved.bytes.some((byte, index) => byte !== expected.bytes![index])) return failure({ code: 'preconditionFailed', params: {} })
    return { ok: true, value: (await inspect(scope, { ...plugin, hash: saved.hash })).data }
  }
  const failure = (error: unknown): GatewayResult<never> => ({ ok: false, error: error && typeof error === 'object' && 'code' in error ? error as import('../contracts/app-error').AppError : { code: 'operationFailed', params: {} } })
  return {
    async load(scope, plugin) { try { return { ok: true, value: (await inspect(scope, plugin)).data } } catch (error) { return failure(error) } },
    async setEnabled(scope, plugin, enabled) {
      const key = scopeKey(scope)
      if (writing.has(key)) return failure({ code: 'preconditionFailed', params: {} })
      writing.add(key)
      try {
        if (isReadOnlyNativeResource(scope.agentId, 'plugin', plugin.identifier, policies)) throw { code: 'preconditionFailed', params: {} }
        const { adapter, file, data, inventory } = await inspect(scope, plugin)
        if (data.incomplete) throw { code: 'preconditionFailed', params: {} }
        const change = adapter.master(file, plugin, inventory, enabled)
        const write = scope.projectPath ? gateway.writeProjectPlugin?.bind(gateway) : gateway.writeUserPlugin?.bind(gateway)
        if (!write) throw { code: 'unsupported', params: {} }
        const result = await write({ path: scope.projectPath ?? '', agentId: scope.agentId, identifier: plugin.identifier, enabled, expectedHash: plugin.hash, ...change })
        return result.ok ? await verify(scope, plugin, change.file) : result
      } catch (error) { return failure(error) } finally { writing.delete(key) }
    },
    async toggle(scope, plugin, child, enabled) {
      const key = scopeKey(scope)
      if (writing.has(key)) return failure({ code: 'preconditionFailed', params: {} })
      writing.add(key)
      try {
        if (isReadOnlyNativeResource(scope.agentId, 'plugin', plugin.identifier, policies)) throw { code: 'preconditionFailed', params: {} }
        // 每次写入重新枚举，不能用旧清单覆盖新增子资源。 / Refresh inventory before writes so new resources are never lost to a stale list.
        const { adapter, file, data } = await inspect(scope, plugin)
        if (data.incomplete) throw { code: 'preconditionFailed', params: {} }
        // 整包关闭时仅允许先开启总开关。 / Closed packages must be enabled before editing children.
        if (adapters.resourceCapability && !adapters.resourceCapability(scope.agentId, scope.projectPath ? 'project' : 'user', 'plugin')?.children?.toggle) throw { code: 'unsupported', params: {} }
        if (!data.editable) throw { code: 'preconditionFailed', params: {} }
        const change = adapter.change(file, plugin, data.children, child, enabled)
        const request = { path: scope.projectPath ?? '', agentId: scope.agentId, identifier: plugin.identifier, enabled, expectedHash: plugin.hash, ...change }
        const write = scope.projectPath ? gateway.writeProjectPlugin?.bind(gateway) : gateway.writeUserPlugin?.bind(gateway)
        if (!write) throw { code: 'unsupported', params: {} }
        const result = await write(request)
        return result.ok ? await verify(scope, plugin, change.file) : result
      } catch (error) { return failure(error) } finally { writing.delete(key) }
    },
  }
}
