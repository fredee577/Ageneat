import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { ProjectLock } from '../contracts/project-write'
import type { AgentId } from '../domain/agent'
import type { GatewayResult } from './ports/native-gateway'

export interface PreparedProjectFolder {
  path: string
  selection: LibraryResource[]
  skippedCount: number
  gitIgnoreMode: NonNullable<ProjectLock['gitIgnoreMode']> | null
}

export async function prepareProjectFolder(
  path: string,
  agentId: AgentId,
  catalog: LibraryCatalog,
  readLock: (path: string, agentId: AgentId) => Promise<GatewayResult<ProjectLock | null>>,
): Promise<GatewayResult<PreparedProjectFolder | null>> {
  try {
    const result = await readLock(path, agentId)
    if (!result.ok) return result
    const lock = result.value
    if (!lock || lock.agentId !== agentId) return { ok: true, value: null }
    const selection: LibraryResource[] = []
    let skippedCount = 0
    const seen = new Set<string>()
    const orders = new Set<number>()
    for (const reference of lock.resources) {
      const instruction = reference.resourceId.startsWith('instruction/')
      if (seen.has(reference.resourceId) || (instruction && (!Number.isInteger(reference.order) || reference.order! < 0 || orders.has(reference.order!)))) {
        return { ok: false, error: { code: 'invalidRequest', params: {} } }
      }
      seen.add(reference.resourceId)
      if (instruction) orders.add(reference.order!)
    }
    // 只解析 Library 引用，不读取 Agent 原生资源。 / Resolve Library references only, never read native Agent resources.
    for (const reference of [...lock.resources].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))) {
      const resource = catalog.resources.find((entry) => entry.id === reference.resourceId)
      if (!resource || resource.kind === 'preset' || (resource.kind === 'plugin' && reference.version && reference.version !== resource.version)) {
        skippedCount += 1
      } else selection.push(resource)
    }
    return { ok: true, value: { path, selection, skippedCount, gitIgnoreMode: lock.gitIgnoreMode ?? null } }
  } catch {
    return { ok: false, error: { code: 'operationFailed', params: {} } }
  }
}

export function combineProjectResources(current: readonly LibraryResource[], incoming: readonly LibraryResource[], mode: 'merge' | 'replace'): LibraryResource[] {
  const resources = mode === 'merge' ? [...current, ...incoming] : incoming
  return [...new Map(resources.map((resource) => [resource.id, resource])).keys()].map((id) => resources.find((resource) => resource.id === id)!)
}
