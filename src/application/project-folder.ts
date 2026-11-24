import { configurationLockSelection } from './configuration-resources'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { ProjectLock, ProjectSnapshot, ProjectFile, ConfigurationScope } from '../contracts/project-write'
import type { AgentId } from '../domain/agent'
import type { GatewayResult } from './ports/native-gateway'

export interface PreparedProjectFolder {
  path: string
  selection: LibraryResource[]
  skippedResources?: import('./configuration-resources').SkippedConfigurationResource[]
  lockUpdatedAt?: string
  skippedCount: number
  gitIgnoreMode: NonNullable<ProjectLock['gitIgnoreMode']> | null
}

export async function prepareProjectFolder(
  path: string,
  agentId: AgentId,
  catalog: LibraryCatalog,
  readLock: (path: string, agentId: AgentId) => Promise<GatewayResult<ProjectLock | null>>,
  inspection?: { files: () => Promise<GatewayResult<ProjectFile[]>>; adapter: import('./ports/agent-adapter').AgentAdapter | undefined; scope: ConfigurationScope; omitInstructions?: boolean; checkModified?: boolean },
): Promise<GatewayResult<PreparedProjectFolder | null>> {
  try {
    const result = await readLock(path, agentId)
    if (!result.ok) return result
    const lock = result.value && inspection?.omitInstructions ? { ...result.value, resources: result.value.resources.filter(item => !item.resourceId.startsWith('instruction/')) } : result.value
    if (!lock || lock.agentId !== agentId) return { ok: true, value: null }
    const modifiedIds = new Set<string>()
    let files: ProjectFile[] | undefined
    if (inspection?.checkModified !== false && lock.outputs.length && inspection?.adapter?.configurationModifiedResources) {
      const result = await inspection.files()
      if (!result.ok) return result
      files = result.value
      const snapshot: ProjectSnapshot = { input: { path, agentId, resources: lock.resources }, projectId: lock.projectId, lock, lockHash: null, files: result.value, resources: [] }
      inspection.adapter.configurationModifiedResources(snapshot, inspection.scope).forEach(id => modifiedIds.add(id))
    }
    const selected = configurationLockSelection(catalog.resources, lock, modifiedIds, files)
    if (!selected.ok) return selected
    const { selection, skippedCount, skippedResources } = selected.value
    for (const item of skippedResources) {
      const issue = catalog.issues?.find(issue => issue.kind === item.kind && (
        issue.path.replace(/\\/g, '/').endsWith('/' + item.resourceId.split('/').slice(1).join('/') + (item.kind === 'preset' ? '.json' : item.kind === 'instruction' ? '.md' : ''))
      ))
      if (issue) Object.assign(item, { name: issue.name, path: issue.path, reason: 'readFailed', readReason: issue.reason, field: issue.field })
    }
    return { ok: true, value: { path, selection, skippedCount, skippedResources, lockUpdatedAt: lock.updatedAt, gitIgnoreMode: lock.gitIgnoreMode ?? null } }
  } catch {
    return { ok: false, error: { code: 'operationFailed', params: {} } }
  }
}

export function combineProjectResources(current: readonly LibraryResource[], incoming: readonly LibraryResource[], mode: 'merge' | 'replace'): LibraryResource[] {
  const resources = mode === 'merge' ? [...current, ...incoming] : incoming
  return [...new Map(resources.map((resource) => [resource.id, resource])).keys()].map((id) => resources.find((resource) => resource.id === id)!)
}


export async function removeUnavailableConfigurationReferences(
  services: import('./project-library').ConfigurationLibraryServices,
  folder: PreparedProjectFolder,
  agentId: AgentId,
  catalog: LibraryCatalog,
  resourceIds: string[],
): Promise<GatewayResult<PreparedProjectFolder | null>> {
  if (!services.removeLockReferences || !folder.lockUpdatedAt || !resourceIds.length || resourceIds.some(id => !folder.skippedResources?.some(item => item.resourceId === id))) {
    return { ok: false, error: { code: 'invalidRequest', params: {} } }
  }
  const result = await services.removeLockReferences(folder.path, agentId, resourceIds, folder.lockUpdatedAt)
  if (!result.ok) return result
  services.discovery?.invalidate(folder.path, agentId)
  services.modifiedCache?.invalidate(folder.path, agentId)
  return services.prepareFolder(folder.path, agentId, catalog)
}
