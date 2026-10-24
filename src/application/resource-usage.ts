import type { ResourceUsage, ResourceUsageLocation } from '../contracts/resource-usage'
import type { ProjectSnapshot } from '../contracts/project-write'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'

// 一次调用读取一次，返回可复用索引；统计显式配置的原生 Plugin，不区分启用状态，不触发安装扫描或写入。 / Count explicitly configured native plugins regardless of enablement without installation scans or writes.
export async function loadResourceUsage(gateway: Pick<NativeGateway, 'readResourceUsage' | 'readLibrary' | 'readPluginSource'>, adapters: AdapterRegistry): Promise<GatewayResult<ResourceUsage>> {
  try {
    const result = await gateway.readResourceUsage!()
    if (!result.ok) return result
    const usage: ResourceUsage = { byResourceId: Object.create(null), issues: [], incomplete: result.value.incomplete }
    for (const lock of result.value.locks) {
      for (const resourceId of new Set(lock.resourceIds)) {
        // Lock 仅统计 Skill/MCP 纳管位置；Instruction 不可追踪，Plugin 另读原生配置。 / Locks count managed Skill/MCP locations only; Instructions are untracked and Plugins use native configs.
        if (!resourceId.startsWith('skill/') && !resourceId.startsWith('mcp/')) continue
        const location: ResourceUsageLocation = { scope: lock.scope, agentId: lock.agentId, path: lock.path, projectId: lock.projectId, projectName: lock.projectName }
        if (resourceId.startsWith('skill/')) {
          try {
            // 仅复用 Adapter 的 Skill 路径映射，无实体文件快照。 / Reuse only the Adapter's Skill path mapping, with no file snapshots.
            const snapshot: ProjectSnapshot = { input: { path: lock.path, agentId: lock.agentId, resources: [] }, projectId: lock.projectId ?? '', files: [], lock: null, lockHash: null, resources: [] }
            const paths = lock.scope === 'shared' ? [] : adapters.get(lock.agentId)?.configurationResourcePaths?.(snapshot, lock.scope, resourceId) ?? []
            const outputs = lock.outputs.filter(output => output.resourceId === resourceId || paths.includes(output.path))
            if (outputs.length === 1 && outputs[0].mode) {
              location.skillMode = outputs[0].mode
              if (outputs[0].mode === 'symlink' && outputs[0].target) location.target = outputs[0].target
            } else usage.incomplete = true
          } catch { usage.incomplete = true }
        }
        const locations = usage.byResourceId[resourceId] ??= []
        if (!locations.some(item => item.scope === location.scope && item.agentId === location.agentId && item.path === location.path)) locations.push(location)
      }
    }
    const configs = result.value.pluginConfigs
    const identities = new Map<string, string[]>()
    const catalog = configs.length && gateway.readLibrary ? await gateway.readLibrary() : null
    if (configs.length && !catalog?.ok) { usage.incomplete = true; usage.issues.push({ path: '', reason: 'resourceMappingFailed' }) }
    if (catalog?.ok) await Promise.all(catalog.value.resources.filter(resource => resource.kind === 'plugin').map(async resource => {
      try {
        const source = await gateway.readPluginSource?.(resource.id, resource.path)
        if (!source?.ok) { usage.incomplete = true; usage.issues.push({ path: resource.path, reason: 'resourceMappingFailed' }); return }
        const key = `${source.value.agentId}:${source.value.identifier}`
        identities.set(key, [...(identities.get(key) ?? []), resource.id])
      } catch { usage.incomplete = true; usage.issues.push({ path: resource.path, reason: 'resourceMappingFailed' }) }
    }))
    for (const config of configs) {
      const issue = (reason: import('../contracts/resource-usage').ResourceUsageIssue['reason'], identifier?: string) => {
        usage.incomplete = true
        usage.issues.push({ agentId: config.agentId, scope: config.scope, path: config.path, reason, ...(identifier ? { identifier } : {}) })
      }
      if (config.readFailed || !config.file) { issue('readFailed'); continue }
      const adapter = adapters.get(config.agentId)
      if (!adapter?.projectPlugins) { issue('unsupported'); continue }
      try {
        for (const plugin of adapter.projectPlugins([config.file])) {
          // Library 外的插件没有可展示的资源，但不代表配置读取失败。 / Non-library plugins have no resource entry, not a read failure.
          for (const resourceId of identities.get(`${config.agentId}:${plugin.identifier}`) ?? []) {
            const locations = usage.byResourceId[resourceId] ??= []
            if (!locations.some(item => item.scope === config.scope && item.agentId === config.agentId && item.path === config.path)) {
              locations.push({ scope: config.scope, agentId: config.agentId, path: config.path, projectId: config.projectId, projectName: config.projectName })
            }
          }
        }
      } catch { issue('invalidConfiguration') }
    }
    return { ok: true, value: usage }
  } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
}
