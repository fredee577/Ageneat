import type { ProjectListItem } from '../contracts/project-discovery'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { GatewayResult } from './ports/native-gateway'
import type { ProjectLibraryServices } from './project-library'
import { initialPresetResourceId } from './create-initial-presets'
import { executableAgentIds, type ExecutableAgentId } from '../domain/agent'

export interface ProjectOverviewData {
  catalog: LibraryCatalog
  resources: LibraryResource[]
  previousSetupPreset: LibraryResource | null
}

/** 项目概览仅展示 lock 已引用的资源；未管理项目不推断本地 Agent 配置。 / Project overview shows only lock references and never infers unmanaged Agent settings. */
export async function loadProjectOverview(project: ProjectListItem, services: ProjectLibraryServices): Promise<GatewayResult<ProjectOverviewData>> {
  const agentId = project.agentId
  if (!project.path || !isExecutableAgent(agentId)) return { ok: false, error: { code: 'unsupported', params: {} } }
  const catalog = await services.loadResources(agentId)
  if (!catalog.ok) return catalog
  const previousSetupPreset = catalog.value.resources.find((resource) => resource.id === initialPresetResourceId(agentId)
    && resource.kind === 'preset' && resource.preset?.agentId === agentId) ?? null
  if (!project.managed) return { ok: true, value: { catalog: catalog.value, resources: [], previousSetupPreset } }
  const folder = await services.prepareFolder(project.path, agentId, catalog.value)
  if (!folder.ok) return folder
  return { ok: true, value: { catalog: catalog.value, resources: folder.value?.selection ?? [], previousSetupPreset } }
}

function isExecutableAgent(agentId: ProjectListItem['agentId']): agentId is ExecutableAgentId {
  return executableAgentIds.includes(agentId as ExecutableAgentId)
}
