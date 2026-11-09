import type { GatewayResult } from './ports/native-gateway'
import type { ResourceDeletePreview, ResourceDeleteRequest } from '../contracts/resource-delete'
export interface ResourceDeleteServices {
  prepare(resourceId: string): Promise<GatewayResult<ResourceDeletePreview>>
  remove(request: ResourceDeleteRequest): Promise<GatewayResult<void>>
}

// Adapter 只生成配置条目的局部删除，执行端独立校验并统一恢复。 / Adapters generate entry removals; native execution validates and recovers them together.
export function createResourceDeleteServices(
  adapters: import('./ports/adapter-registry').AdapterRegistry,
  gateway: Pick<import('./ports/native-gateway').NativeGateway, 'prepareDeleteLibrarySkill' | 'deleteLibrarySkill' | 'prepareDeleteLibraryMcp' | 'deleteLibraryMcp' | 'prepareDeleteLibraryPlugin' | 'deleteLibraryPlugin'>,
  onDeleted: () => void,
): ResourceDeleteServices {
  const pending = new Map<string, { checksum: string; configurations: import('../contracts/resource-delete').ResourceDeleteWrite[] }>()
  return {
    async prepare(id) {
      pending.delete(id)
      try {
        const result = id.startsWith('plugin/') ? await gateway.prepareDeleteLibraryPlugin!(id) : id.startsWith('mcp/') ? await gateway.prepareDeleteLibraryMcp!(id) : await gateway.prepareDeleteLibrarySkill!(id)
        if (!result.ok) return result
        const configurations = (result.value.configurations ?? []).flatMap(configuration => {
          const adapter = adapters.get(configuration.agentId)
          if (!adapter?.createProjectClearWrites) throw Error('Unsupported configuration')
          return adapter.createProjectClearWrites(configuration.check).map(write => ({ root: configuration.root, agentId: configuration.agentId, write }))
        })
        pending.set(id, { checksum: result.value.checksum, configurations })
        const { configurations: _configurations, ...preview } = result.value
        return { ok: true, value: preview }
      } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
    async remove(request) {
      const prepared = pending.get(request.resourceId)
      if (!prepared || prepared.checksum !== request.checksum) return { ok: false, error: { code: 'preconditionFailed', params: { reason: 'skillDeleteChanged' } } }
      try {
        const input = { ...request, configurations: prepared.configurations }
        const result = request.resourceId.startsWith('plugin/') ? await gateway.deleteLibraryPlugin!(input) : request.resourceId.startsWith('mcp/') ? await gateway.deleteLibraryMcp!(input) : await gateway.deleteLibrarySkill!(input)
        pending.delete(request.resourceId)
        if (result.ok) onDeleted()
        return result
      } catch { pending.delete(request.resourceId); return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
  }
}
