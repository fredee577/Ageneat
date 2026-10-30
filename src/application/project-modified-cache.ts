import type { AgentId } from '../domain/agent'
import type { LibraryResource } from '../contracts/library'
import type { GatewayResult } from './ports/native-gateway'

export interface ProjectModifiedSnapshot {
  modifiedResources: LibraryResource[]
  resources: LibraryResource[]
}

// 同轮合并在途检测并复用结果；旧轮完成后不回填新轮缓存。 / Share in-flight checks and results without repopulating a reset round.
export function createProjectModifiedCache() {
  const entries = new Map<string, Promise<GatewayResult<ProjectModifiedSnapshot>>>()
  const key = (path: string, agent: AgentId) => JSON.stringify([agent, path])
  return {
    invalidate(path?: string, agent?: AgentId) {
      if (path !== undefined && agent) entries.delete(key(path, agent))
      else entries.clear()
    },
    read(path: string, agent: AgentId, load: () => Promise<GatewayResult<ProjectModifiedSnapshot>>) {
      const id = key(path, agent)
      let request = entries.get(id)
      if (!request) {
        request = Promise.resolve().then(load).catch(() => ({ ok: false as const, error: { code: 'operationFailed' as const, params: {} } }))
        entries.set(id, request)
      }
      return request
    },
  }
}
