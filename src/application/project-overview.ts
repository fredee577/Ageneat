import { overlayDiscoveredResources } from './resource-discovery'
import type { ProjectListItem } from '../contracts/project-discovery'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { GatewayResult } from './ports/native-gateway'
import type { ProjectLibraryServices } from './project-library'
import { executableAgentIds, type ExecutableAgentId } from '../domain/agent'

export interface ProjectOverviewData {
  modifiedResources?: LibraryResource[]
  managedChanged?: boolean
  managementError?: import('../contracts/app-error').AppError
  plugins?: import('../contracts/project-plugin').ProjectPlugin[]
  catalog: LibraryCatalog
  resources: LibraryResource[]
}

/** 轻量发现后按需入库、纳管与比较；Instruction 和 Plugin 独立读取原生配置。 / Discover before optional import, adoption and comparison; read native Instructions and Plugins separately. */
export async function loadProjectOverview(project: ProjectListItem, services: ProjectLibraryServices): Promise<GatewayResult<ProjectOverviewData>> {
  const agentId = project.agentId
  if (!project.path || !isExecutableAgent(agentId)) return { ok: false, error: { code: 'unsupported', params: {} } }
  await services.discovery?.scan(project.path, agentId)
  if (!project.isHomeDirectory && (!project.pathStatus || project.pathStatus === 'available')) await services.autoImport?.run(project.path, agentId)
  const management = !project.isHomeDirectory && (!project.pathStatus || project.pathStatus === 'available') ? await services.autoManage?.(project.path, agentId) : undefined
  const managedChanged = !project.managed && Boolean(management?.ok && management.value > 0)
  const managementError = management && !management.ok ? management.error : undefined
  const catalog = await services.loadResources(agentId)
  if (!catalog.ok) return catalog
  const detect = async () => {
    if (services.discovery && !services.showModifiedStatusInOverview) return { ok: true as const, value: { modifiedResources: [], resources: [] } }
    // 仅复用本次 Overview 的采集；编辑入口仍独立重新读取。 / Reuse this Overview observation only; editors still read afresh.
    const checked = services.showModifiedStatusInOverview && services.loadExistingProjectInspection ? await services.loadExistingProjectInspection(project.path!, agentId) : undefined
    if (checked && !checked.ok) return checked
    const inspection = checked?.ok ? checked.value.inspection : undefined
    const existing = checked?.ok ? { ok: true as const, value: checked.value.rows } : services.showModifiedStatusInOverview && services.loadExistingProjectResources ? await services.loadExistingProjectResources(project.path!, agentId) : { ok: true as const, value: [] }
    if (!existing.ok) return existing
    // 未纳管差异与已纳管的 Lock 差异分开展示，避免误标为已管理。 / Keep unowned Library differences separate from managed lock differences.
    const modifiedResources = existing.value.filter(row => !row.managed && row.status === 'modified').flatMap(row => {
      const resource = catalog.value.resources.find(resource => resource.id === row.resourceId)
      return resource ? [{ ...resource, name: row.name, modified: true, previewPath: row.path, previewTarget: row.target,
        ...(row.kind === 'skill' ? { skillMode: row.symlink ? 'symlink' as const : 'copy' as const, skillMetrics: row.skillMetrics } : {}) }] : []
    })
    const folder = project.managed || managedChanged ? await services.prepareFolder(project.path!, agentId, catalog.value, true, ...(inspection ? [inspection] as const : [])) : { ok: true as const, value: null }
    if (!folder.ok) return folder
    return { ok: true as const, value: { modifiedResources, resources: (folder.value?.selection ?? []).filter(resource => resource.kind !== 'instruction' && (!services.loadProjectPlugins || resource.kind !== 'plugin')) } }
  }
  const detected = services.showModifiedStatusInOverview && services.modifiedCache ? await services.modifiedCache.read(project.path, agentId, detect) : await detect()
  if (!detected.ok) return detected
  const discovered = services.discovery ? await services.discovery.load(project.path, agentId) : undefined
  if (discovered && !discovered.ok) return discovered
  let resources = discovered?.ok ? overlayDiscoveredResources(discovered.value, [...detected.value.resources, ...detected.value.modifiedResources]) : detected.value.resources
  if (services.discovery) resources = await services.discovery.withMetrics(project.path, agentId, resources)
  const instructions = services.loadInstructionOverview ? await services.loadInstructionOverview(project.path, agentId) : { ok: true as const, value: [] }
  if (!instructions.ok) return instructions
  const plugins = services.loadProjectPlugins ? await services.loadProjectPlugins(project.path, agentId) : { ok: true as const, value: [] }
  if (!plugins.ok) return plugins
  return { ok: true, value: { ...(management ? { managedChanged, managementError } : {}), modifiedResources: discovered ? [] : detected.value.modifiedResources, catalog: catalog.value, plugins: plugins.value, resources: [...instructions.value, ...resources] } }
}

function isExecutableAgent(agentId: ProjectListItem['agentId']): agentId is ExecutableAgentId {
  return executableAgentIds.includes(agentId as ExecutableAgentId)
}

// 保存后只复查资源，跳过自动导入与纳管。 / Recheck after save without importing or adopting resources.
export function refreshProjectResources(project: ProjectListItem, services: ProjectLibraryServices) {
  if (project.path) services.modifiedCache?.invalidate(project.path, project.agentId)
  return loadProjectOverview(project, { ...services, autoImport: undefined, autoManage: undefined })
}
