import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { ProjectLock, ProjectSnapshot, ProjectFile, ConfigurationScope } from '../contracts/project-write'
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
  inspection?: { files: () => Promise<GatewayResult<ProjectFile[]>>; adapter: import('./ports/agent-adapter').AgentAdapter | undefined; scope: ConfigurationScope },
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
    const modifiedIds = new Set<string>()
    if (lock.outputs.length && inspection?.adapter?.configurationResourcePaths) {
      const result = await inspection.files()
      if (!result.ok) return result
      const snapshot: ProjectSnapshot = { input: { path, agentId, resources: lock.resources }, projectId: lock.projectId, lock, lockHash: null, files: result.value, resources: [] }
      const modifiedPaths = new Set(lock.outputs.filter(output => {
        const current = snapshot.files.find(file => file.path === output.path)
        return current?.hash != null && (current.hash !== output.hash || current.executable !== output.executable)
      }).map(output => output.path))
      for (const reference of lock.resources) if (inspection.adapter.configurationResourcePaths(snapshot, inspection.scope, reference.resourceId).some(path => modifiedPaths.has(path))) modifiedIds.add(reference.resourceId)
    }
    for (const reference of [...lock.resources].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))) {
      const resource = catalog.resources.find((entry) => entry.id === reference.resourceId)
      if (!resource || resource.kind === 'preset' || (resource.kind === 'plugin' && reference.version && reference.version !== resource.version)) {
        skippedCount += 1
      } else selection.push({ ...resource, modified: modifiedIds.has(resource.id) })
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
