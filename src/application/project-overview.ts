import type { ProjectListItem } from '../contracts/project-discovery'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { GatewayResult } from './ports/native-gateway'
import type { ProjectLibraryServices } from './project-library'
import { executableAgentIds, type ExecutableAgentId } from '../domain/agent'

export interface ProjectOverviewData {
  catalog: LibraryCatalog
  resources: LibraryResource[]
}

/** Instruction 来自实际文件，其余资源仍解析 Lock。 / Instructions come from actual files; other resources resolve lock references. */
export async function loadProjectOverview(project: ProjectListItem, services: ProjectLibraryServices): Promise<GatewayResult<ProjectOverviewData>> {
  const agentId = project.agentId
  if (!project.path || !isExecutableAgent(agentId)) return { ok: false, error: { code: 'unsupported', params: {} } }
  const catalog = await services.loadResources(agentId)
  if (!catalog.ok) return catalog
  const instructions = services.loadInstructionOverview ? await services.loadInstructionOverview(project.path, agentId) : { ok: true as const, value: [] }
  if (!instructions.ok) return instructions
  if (!project.managed) return { ok: true, value: { catalog: catalog.value, resources: instructions.value } }
  const folder = await services.prepareFolder(project.path, agentId, catalog.value, true)
  if (!folder.ok) return folder
  return { ok: true, value: { catalog: catalog.value, resources: [...instructions.value, ...(folder.value?.selection ?? []).filter(resource => resource.kind !== 'instruction')] } }
}

function isExecutableAgent(agentId: ProjectListItem['agentId']): agentId is ExecutableAgentId {
  return executableAgentIds.includes(agentId as ExecutableAgentId)
}
