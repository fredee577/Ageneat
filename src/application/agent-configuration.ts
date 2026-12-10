import { managesResource } from './agent-capabilities'
import { overlayDiscoveredResources, type ResourceDiscovery } from './resource-discovery'
import { createAgentSettingsServices, type AgentSettingsServices } from './agent-settings'
import { resolvePluginLibraryIdentity } from './plugin-library-identity'
import type { UserPluginServices } from './user-plugin'
import { loadInstructionDraft, loadInstructionFiles } from './project-library'
import { instructionOverviewResources } from './instruction-overview'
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
  removeConfigurationReferences?(path: string, agentId: AgentId, scope: 'project' | 'user', resourceIds: string[], expectedUpdatedAt: string): Promise<GatewayResult<void>>
  inspectAgentResources?(agentId: AgentId): Promise<GatewayResult<import('../contracts/project-existing').ProjectResourceInspection>>
  readAgentSettings?(agentId: ExecutableAgentId): Promise<GatewayResult<import('../contracts/project-write').ProjectFile>>
  writeAgentSettings?(request: import('../contracts/agent-settings').AgentSettingsWrite): Promise<GatewayResult<import('../contracts/project-write').ProjectFile>>
  readPluginSource?(resourceId: string, path: string): Promise<GatewayResult<import('../contracts/plugin-files').PluginSource>>
  readInstructionOverview?(request: import('../contracts/instruction-overview').InstructionOverviewRequest): Promise<GatewayResult<import('../contracts/instruction-overview').InstructionOverviewFile[]>>
  inspectConfiguration(path: string, agentId: AgentId, scope: import('../contracts/project-write').ConfigurationScope): Promise<GatewayResult<import('../contracts/project-write').ProjectFile[]>>
  ensureAgentLock(agentId: AgentId): Promise<GatewayResult<AgentLock>>
  readAgentLock(agentId: AgentId): Promise<GatewayResult<AgentLock | null>>
  prepareAgentConfiguration(input: AgentConfigurationInput): Promise<GatewayResult<ProjectSnapshot>>
  applyAgentConfiguration(plan: ProjectPlan): Promise<GatewayResult<ProjectWriteResult>>
  pendingAgentConfiguration(agentId: AgentId): Promise<GatewayResult<PendingProject | null>>
  resumeAgentConfiguration(agentId: AgentId): Promise<GatewayResult<ProjectWriteResult>>
  readLibrary(): Promise<GatewayResult<LibraryCatalog>>
  removeReadonlyPresetReferences?: (id: string, checksum: string) => Promise<GatewayResult<LibraryResource>>
  savePreset(input: SavePresetRequest): Promise<GatewayResult<LibraryResource>>
}

export interface AgentConfigurationServices extends ConfigurationLibraryServices, Partial<UserPluginServices> {
  quickSettings?: AgentSettingsServices
  loadOverview(): Promise<GatewayResult<LibraryResource[]>>
}

export function createAgentConfigurationServices(agentId: ExecutableAgentId, adapters: AdapterRegistry, gateway: AgentConfigurationGateway, showModifiedStatusInOverview = false, discovery?: ResourceDiscovery): AgentConfigurationServices {
  const adapter = adapters.get(agentId)
  const read = async (): Promise<GatewayResult<LibraryCatalog>> => {
    const result = await gateway.readLibrary()
    if (!result.ok) return result
    const resources = result.value.resources.filter(resource => adapter?.supportsLibraryResource?.(resource))
    const catalog = { ...result.value, resources }
    return gateway.readPluginSource ? resolvePluginLibraryIdentity(catalog, agentId, (id, path) => gateway.readPluginSource!(id, path)) : { ok: true, value: catalog }
  }
  const inspection = { adapter, scope: 'user' as const, files: () => gateway.inspectConfiguration('', agentId, 'user') }
  const writes = createConfigurationWriteServices(adapters, {
    async prepareProject(input) {
      const catalog = await read()
      if (!catalog.ok) return catalog
      const resources = input.resources.filter(item => !item.resourceId.startsWith('plugin/'))
      if (input.agentId !== agentId || resources.some(resource => !catalog.value.resources.some(item => item.id === resource.resourceId) && !input.existingResources?.some(item => item.resourceId === resource.resourceId && item.action === 'retain'))) {
        return { ok: false, error: { code: 'invalidRequest', params: {} } }
      }
      return gateway.prepareAgentConfiguration({ agentId, resources, existingResources: input.existingResources, ...(input.pluginState ? { pluginState: input.pluginState } : {}), instruction: input.instruction, instructionFiles: input.instructionFiles, removedResources: input.removedResources, ...(input.skillModes ? { skillModes: input.skillModes } : {}) })
    },
    applyProject: plan => gateway.applyAgentConfiguration(plan),
    pendingProject: () => gateway.pendingAgentConfiguration(agentId),
    resumeProject: () => gateway.resumeAgentConfiguration(agentId),
  }, 'user')
  return {
    ...writes,
    removeLockReferences: gateway.removeConfigurationReferences ? (path, _agent, ids, expected) => gateway.removeConfigurationReferences!(path, agentId, 'user', ids, expected) : undefined,
    quickSettings: createAgentSettingsServices(agentId, adapters, gateway),
    instructionTypes: () => adapter?.instructionTypes ?? [],
    loadInstructionFiles: path => loadInstructionFiles(path, agentId, 'user', adapters, inspection.files),
    loadInstructionDraft: (path) => loadInstructionDraft(path, agentId, 'user', adapters, inspection.files),
    async loadOverview() {
      const lock = await gateway.ensureAgentLock(agentId)
      if (!lock.ok) return lock
      const discovered = discovery ? await discovery.load('', agentId) : undefined
      if (discovered && !discovered.ok) return discovered
      const files = managesResource(adapters, agentId, 'user', 'instruction') && gateway.readInstructionOverview ? await gateway.readInstructionOverview({ path: '', agentId, scope: 'user' }) : { ok: true as const, value: [] }
      if (!files.ok) return files
      const instructions = instructionOverviewResources(files.value)
      if (discovery && discovered?.ok) {
        if (!showModifiedStatusInOverview) return { ok: true, value: [...instructions, ...await discovery.withMetrics('', agentId, discovered.value)] }
        const checked = await discovery.compare('', agentId, lock.value, async () => {
          const inspected = gateway.inspectAgentResources ? await gateway.inspectAgentResources(agentId) : undefined
          if (inspected && !inspected.ok) return inspected
          const catalog = await read()
          if (!catalog.ok) return catalog
          const folder = await prepareProjectFolder('', agentId, catalog.value, async () => ({ ok: true, value: { ...lock.value, projectId: agentId } }), {
            ...inspection, omitInstructions: true, checkModified: true,
            ...(inspected?.ok ? { files: async () => ({ ok: true as const, value: inspected.value.files }) } : {}),
          })
          if (!folder.ok) return folder
          const native = inspected?.ok ? adapter?.existingProjectResources?.(inspected.value, 'user') ?? [] : []
          return { ok: true, value: [...(folder.value?.selection ?? []), ...native.filter(row => !row.managed && row.status === 'modified').map(row => ({ id: row.resourceId, modified: true } as LibraryResource))] }
        })
        return checked.ok ? { ok: true, value: [...instructions, ...await discovery.withMetrics('', agentId, overlayDiscoveredResources(discovered.value, checked.value))] } : checked
      }
      if (!lock.value.resources.some(item => !/^(instruction|plugin)\//u.test(item.resourceId))) return { ok: true, value: [...instructions, ...(discovered?.ok ? discovered.value : [])] }
      const catalog = await read()
      if (!catalog.ok) return catalog
      // 无发现结果时由 Lock 回退；Instruction、Plugin 保持原生读取。 / Fall back to Lock without discoveries; retain native Instruction and Plugin reads.
      const folder = await prepareProjectFolder('', agentId, catalog.value, async () => ({ ok: true, value: { ...lock.value!, resources: lock.value.resources.filter(item => !item.resourceId.startsWith('plugin/')), projectId: agentId } }), { ...inspection, omitInstructions: true, checkModified: showModifiedStatusInOverview })
      return folder.ok ? { ok: true, value: [...instructions, ...(discovered?.ok ? overlayDiscoveredResources(discovered.value, folder.value?.selection ?? []) : (folder.value?.selection ?? []).filter(resource => resource.kind !== 'instruction' && resource.kind !== 'plugin'))] } : folder
    },
    pluginConfigurationPath: () => adapter?.pluginConfigurationPath,
    instructionTarget: () => adapter?.userInstructionPath,
    loadResources: () => read(),
    prepareFolder: (path, _agentId, catalog) => prepareProjectFolder(path, agentId, catalog, async () => {
      const result = await gateway.readAgentLock(agentId)
      return result.ok ? { ok: true, value: result.value ? { ...result.value, resources: result.value.resources.filter(item => !item.resourceId.startsWith('plugin/')), projectId: agentId } : null } : result
    }, { ...inspection, omitInstructions: true }),
    removeReadonlyPresetReferences: gateway.removeReadonlyPresetReferences?.bind(gateway),
    async preparePreset(id) {
      const result = await preparePreset(id, adapters, () => gateway.readLibrary(), undefined, agentId)
      if (!result.ok) return result
      if (result.value.agentId !== agentId) return { ok: false, error: { code: 'invalidRequest', params: {} } }
      const catalog = await read()
      if (!catalog.ok) return catalog
      const pluginIdentifiers: string[] = []
      for (const resource of result.value.selection.filter(item => item.kind === 'plugin')) {
        if (!gateway.readPluginSource) return { ok: false, error: { code: 'unsupported', params: {} } }
        const source = await gateway.readPluginSource(resource.id, resource.path)
        if (!source.ok) return source
        if (source.value.agentId !== agentId) return { ok: false, error: { code: 'invalidRequest', params: {} } }
        pluginIdentifiers.push(source.value.identifier)
      }
      return { ok: true, value: { ...result.value, pluginIdentifiers, catalog: catalog.value,
        selection: result.value.selection.flatMap(resource => { const resolved = catalog.value.resources.find(item => item.id === resource.id); return resolved ? [resolved] : [] }),
      } }
    },
    savePreset: input => savePreset(input, adapters, read, request => gateway.savePreset(request)),
  }
}
