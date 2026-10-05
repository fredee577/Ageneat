import type { AgentConfig } from '../contracts/agent-config'
import type { LibraryCatalog } from '../contracts/library'
import type { AgentConfigurationInput, AgentLock, PendingProject, ProjectPlan, ProjectSnapshot, ProjectWriteResult } from '../contracts/project-write'
import type { AgentId, ExecutableAgentId } from '../domain/agent'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { GatewayResult } from './ports/native-gateway'
import { createConfigurationWriteServices } from './project-write'
import type { ConfigurationLibraryServices } from './project-library'
import { prepareProjectFolder } from './project-folder'
import { preparePreset, savePreset } from './preset-workflow'
import type { SavePresetRequest } from '../contracts/preset'
import type { LibraryResource } from '../contracts/library'

export interface AgentConfigurationGateway {
  inspectConfiguration(path: string, agentId: AgentId, scope: import('../contracts/project-write').ConfigurationScope): Promise<GatewayResult<import('../contracts/project-write').ProjectFile[]>>
  readAgentLock(agentId: AgentId): Promise<GatewayResult<AgentLock | null>>
  prepareAgentConfiguration(input: AgentConfigurationInput): Promise<GatewayResult<ProjectSnapshot>>
  applyAgentConfiguration(plan: ProjectPlan): Promise<GatewayResult<ProjectWriteResult>>
  pendingAgentConfiguration(agentId: AgentId): Promise<GatewayResult<PendingProject | null>>
  resumeAgentConfiguration(agentId: AgentId): Promise<GatewayResult<ProjectWriteResult>>
  readLibrary(): Promise<GatewayResult<LibraryCatalog>>
  savePreset(input: SavePresetRequest): Promise<GatewayResult<LibraryResource>>
}

export interface AgentConfigurationServices extends ConfigurationLibraryServices {
  loadOverview(): Promise<GatewayResult<LibraryResource[]>>
}

export function createAgentConfigurationServices(agentId: ExecutableAgentId, adapters: AdapterRegistry, gateway: AgentConfigurationGateway, config: AgentConfig): AgentConfigurationServices {
  const adapter = adapters.get(agentId)
  const rules = config.agents[agentId]?.resourceAccess
  const blocked = (id: string) => Boolean(rules?.[id.split('/')[0] as keyof typeof rules])
  const read = async (): Promise<GatewayResult<LibraryCatalog>> => {
    const result = await gateway.readLibrary()
    if (!result.ok) return result
    return { ok: true, value: { ...result.value, resources: result.value.resources.filter(resource =>
      adapter?.supportsLibraryResource?.(resource) && (resource.kind !== 'instruction' || resource.scope !== 'project')
      && (resource.kind === 'preset' || rules?.[resource.kind]?.availability !== 'hidden'),
    ).map(resource => ({ ...resource, disabled: resource.kind !== 'preset' && rules?.[resource.kind]?.availability === 'disabled' })) } }
  }
  const inspection = { adapter, scope: 'user' as const, files: () => gateway.inspectConfiguration('', agentId, 'user') }
  const writes = createConfigurationWriteServices(adapters, {
    async prepareProject(input) {
      const lock = await gateway.readAgentLock(agentId)
      if (!lock.ok) return lock
      // 禁写只阻止新配置；保留此前 Lock 中的受限引用。 / Restrictions prevent additions while retaining already managed references.
      const retained = lock.value?.resources.filter(resource => blocked(resource.resourceId)) ?? []
      const catalog = await read()
      if (!catalog.ok) return catalog
      const resources = input.resources.filter(resource => !blocked(resource.resourceId))
      if (input.agentId !== agentId || resources.some(resource => !catalog.value.resources.some(item => item.id === resource.resourceId))) {
        return { ok: false, error: { code: 'invalidRequest', params: {} } }
      }
      return gateway.prepareAgentConfiguration({ agentId, resources: [...resources, ...retained] })
    },
    applyProject: plan => gateway.applyAgentConfiguration(plan),
    pendingProject: () => gateway.pendingAgentConfiguration(agentId),
    resumeProject: () => gateway.resumeAgentConfiguration(agentId),
  }, 'user', Object.keys(rules ?? {}))
  return {
    ...writes,
    async loadOverview() {
      const lock = await gateway.readAgentLock(agentId)
      if (!lock.ok) return lock
      if (!lock.value) return { ok: true, value: [] }
      const catalog = await read()
      if (!catalog.ok) return catalog
      // 概览仅解析已应用引用，复用项目级排序与有效性判断。 / Overview resolves applied references using project ordering and validation.
      const folder = await prepareProjectFolder('', agentId, catalog.value, async () => ({ ok: true, value: { ...lock.value!, projectId: agentId } }), inspection)
      return folder.ok ? { ok: true, value: folder.value?.selection ?? [] } : folder
    },
    instructionTarget: () => adapter?.userInstructionPath,
    loadResources: () => read(),
    prepareFolder: (path, _agentId, catalog) => prepareProjectFolder(path, agentId, catalog, async () => {
      const result = await gateway.readAgentLock(agentId)
      return result.ok ? { ok: true, value: result.value ? { ...result.value, projectId: agentId } : null } : result
    }, inspection),
    async preparePreset(id) {
      const result = await preparePreset(id, adapters, () => gateway.readLibrary())
      if (!result.ok) return result
      if (result.value.resource.preset?.agentId !== agentId) return { ok: false, error: { code: 'invalidRequest', params: {} } }
      const catalog = await read()
      if (!catalog.ok) return catalog
      return { ok: true, value: { ...result.value, catalog: catalog.value,
        selection: result.value.selection.filter(resource => !blocked(resource.id) && catalog.value.resources.some(item => item.id === resource.id)),
      } }
    },
    savePreset: input => savePreset(input, adapters, read, request => gateway.savePreset(request)),
  }
}
