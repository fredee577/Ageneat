import type { ResourceUsage, ResourceUsageLocation } from '../contracts/resource-usage'
import type { ProjectSnapshot } from '../contracts/project-write'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'

// 一次调用读取一次，返回可复用索引；不触发 Overview 校验、扫描或任何写入。 / Read once per call and return a reusable index without validation scans or writes.
export async function loadResourceUsage(gateway: Pick<NativeGateway, 'readResourceUsage'>, adapters: AdapterRegistry): Promise<GatewayResult<ResourceUsage>> {
  try {
    const result = await gateway.readResourceUsage!()
    if (!result.ok) return result
    const usage: ResourceUsage = { byResourceId: Object.create(null), incomplete: result.value.incomplete }
    for (const lock of result.value.locks) {
      for (const resourceId of new Set(lock.resourceIds)) {
        const location: ResourceUsageLocation = { scope: lock.scope, agentId: lock.agentId, path: lock.path, projectId: lock.projectId, projectName: lock.projectName }
        if (resourceId.startsWith('skill/')) {
          try {
            // 仅复用 Adapter 的 Skill 路径映射，无实体文件快照。 / Reuse only the Adapter's Skill path mapping, with no file snapshots.
            const snapshot: ProjectSnapshot = { input: { path: lock.path, agentId: lock.agentId, resources: [] }, projectId: lock.projectId ?? '', files: [], lock: null, lockHash: null, resources: [] }
            const paths = adapters.get(lock.agentId)?.configurationResourcePaths?.(snapshot, lock.scope, resourceId) ?? []
            const outputs = lock.outputs.filter(output => paths.includes(output.path))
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
    return { ok: true, value: usage }
  } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
}
