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
  inspection?: { files: () => Promise<GatewayResult<ProjectFile[]>>; adapter: import('./ports/agent-adapter').AgentAdapter | undefined; scope: ConfigurationScope; omitInstructions?: boolean },
): Promise<GatewayResult<PreparedProjectFolder | null>> {
  try {
    const result = await readLock(path, agentId)
    if (!result.ok) return result
    const lock = result.value && inspection?.omitInstructions ? { ...result.value, resources: result.value.resources.filter(item => !item.resourceId.startsWith('instruction/')) } : result.value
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
    if (lock.outputs.length && inspection?.adapter?.configurationModifiedResources) {
      const result = await inspection.files()
      if (!result.ok) return result
      const snapshot: ProjectSnapshot = { input: { path, agentId, resources: lock.resources }, projectId: lock.projectId, lock, lockHash: null, files: result.value, resources: [] }
      inspection.adapter.configurationModifiedResources(snapshot, inspection.scope).forEach(id => modifiedIds.add(id))
    }
    for (const reference of [...lock.resources].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))) {
      const resource = catalog.resources.find((entry) => entry.id === reference.resourceId)
      if (!resource || resource.access === 'readOnly' || resource.kind === 'preset' || (resource.kind === 'plugin' && reference.version && reference.version !== resource.version)) {
        skippedCount += 1
      } else {
        const output = resource.kind === 'skill' ? lock.outputs.find(output => output.path.endsWith('/' + reference.resourceId.slice('skill/'.length))) : undefined
        const nativePath = resource.kind === 'mcp' ? lock.outputs.find(output => output.entries?.some(entry => entry.resourceId === resource.id))?.path : output?.path
        selection.push({ ...resource, previewPath: nativePath, modified: modifiedIds.has(resource.id), ...(resource.kind === 'skill' ? { skillMode: output?.mode ?? 'copy', previewPath: output?.path, previewTarget: output?.target } : {}) })
      }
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
