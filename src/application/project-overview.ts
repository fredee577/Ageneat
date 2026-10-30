import type { ProjectListItem } from '../contracts/project-discovery'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { GatewayResult } from './ports/native-gateway'
import type { ProjectLibraryServices } from './project-library'
import { executableAgentIds, type ExecutableAgentId } from '../domain/agent'

export interface ProjectOverviewData {
  managedChanged?: boolean
  managementError?: import('../contracts/app-error').AppError
  plugins?: import('../contracts/project-plugin').ProjectPlugin[]
  catalog: LibraryCatalog
  resources: LibraryResource[]
}

/** 项目 Instruction 和 Plugin 从原生配置读取，其余资源解析 Lock。 / Read project instructions and plugins from native files; resolve other resources from the lock. */
export async function loadProjectOverview(project: ProjectListItem, services: ProjectLibraryServices): Promise<GatewayResult<ProjectOverviewData>> {
  const agentId = project.agentId
  if (!project.path || !isExecutableAgent(agentId)) return { ok: false, error: { code: 'unsupported', params: {} } }
  const management = !project.isHomeDirectory && (!project.pathStatus || project.pathStatus === 'available') ? await services.autoManage?.(project.path, agentId) : undefined
  const managedChanged = !project.managed && Boolean(management?.ok && management.value > 0)
  const managementError = management && !management.ok ? management.error : undefined
  const catalog = await services.loadResources(agentId)
  if (!catalog.ok) return catalog
  const instructions = services.loadInstructionOverview ? await services.loadInstructionOverview(project.path, agentId) : { ok: true as const, value: [] }
  if (!instructions.ok) return instructions
  const plugins = services.loadProjectPlugins ? await services.loadProjectPlugins(project.path, agentId) : { ok: true as const, value: [] }
  if (!plugins.ok) return plugins
  if (!project.managed && !managedChanged) return { ok: true, value: { ...(management ? { managedChanged, managementError } : {}), catalog: catalog.value, plugins: plugins.value, resources: instructions.value } }
  const folder = await services.prepareFolder(project.path, agentId, catalog.value, true)
  if (!folder.ok) return folder
  return { ok: true, value: { ...(management ? { managedChanged, managementError } : {}), catalog: catalog.value, plugins: plugins.value, resources: [...instructions.value, ...(folder.value?.selection ?? []).filter(resource => resource.kind !== 'instruction' && (!services.loadProjectPlugins || resource.kind !== 'plugin'))] } }
}

function isExecutableAgent(agentId: ProjectListItem['agentId']): agentId is ExecutableAgentId {
  return executableAgentIds.includes(agentId as ExecutableAgentId)
}
