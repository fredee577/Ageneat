import { managesResource } from './agent-capabilities'
import { resourceCapability } from './agent-capabilities'
import { instructionTargetMatches } from './instruction-files'
import { compareResourceNames } from './resource-name-order'
import { resolvePluginLibraryIdentity, type ReadPluginSource } from './plugin-library-identity'
import type { ProjectWriteServices } from './project-write'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { AgentId } from '../domain/agent'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { GatewayResult } from './ports/native-gateway'

export interface ProjectLibraryServices extends ProjectWriteServices {
  presetEditor?: import('./preset-editor').PresetEditorServices
  discovery?: import('./resource-discovery').ResourceDiscovery
  showModifiedStatusInOverview?: boolean
  resetAutoMaintenance?: () => void
  modifiedCache?: ReturnType<typeof import('./project-modified-cache').createProjectModifiedCache>
  autoManage?: (path: string, agentId: AgentId) => Promise<GatewayResult<number>>
  autoImport?: import('./project-auto-import').ProjectAutoImportServices
  loadExistingProjectInspection?: ReturnType<typeof import('./project-existing').createExistingProjectServices>['loadExistingProjectInspection']
  loadExistingProjectResources?(path: string, agent: AgentId): Promise<GatewayResult<import('../contracts/project-existing').ExistingProjectResource[]>>
  loadUserPlugins?: import('./user-plugin').UserPluginServices['loadUserPlugins']
  pluginConfigurationPath?(agentId: AgentId): string | undefined

  loadExistingProjectPlugins?(path: string, agent: AgentId): Promise<GatewayResult<import('../contracts/project-plugin').ProjectPlugin[]>>
  loadProjectPlugins?(path: string, agent: AgentId): Promise<GatewayResult<import('../contracts/project-plugin').ProjectPlugin[]>>
  setProjectPluginEnabled?(path: string, agent: AgentId, plugin: import('../contracts/project-plugin').ProjectPlugin, enabled: boolean): Promise<GatewayResult<void>>
  instructionTypes?(agentId: AgentId): readonly import('../contracts/instruction-type').InstructionType[]
  loadInstructionFiles?(path: string, agentId: AgentId): Promise<GatewayResult<import('../contracts/project-write').ProjectFile[]>>
  loadInstructionDraft?(path: string, agentId: AgentId): Promise<GatewayResult<import('../contracts/project-write').ProjectFile>>
  supportsApiConfiguration?(agentId: AgentId, scope: import('../contracts/project-write').ConfigurationScope): boolean
  pickerResources?(agentId: AgentId, resources: readonly LibraryResource[]): LibraryResource[]
  loadInstructionOverview?(path: string, agentId: AgentId): Promise<GatewayResult<LibraryResource[]>>
  removeLockReferences?(path: string, agentId: AgentId, resourceIds: string[], expectedUpdatedAt: string): Promise<GatewayResult<void>>
  prepareFolder(path: string, agentId: AgentId, catalog: LibraryCatalog, overviewOnly?: boolean, inspection?: import('../contracts/project-existing').ProjectResourceInspection): Promise<GatewayResult<import('./project-folder').PreparedProjectFolder | null>>
  gitInfoExcludeAvailable?(path: string): Promise<GatewayResult<boolean>>
  instructionTarget(agentId: AgentId): string | undefined
  loadResources(agentId: AgentId): Promise<GatewayResult<LibraryCatalog>>
  removeReadonlyPresetReferences?(resourceId: string, expectedChecksum: string): Promise<GatewayResult<LibraryResource>>
  preparePreset(id: string, agentId?: AgentId): Promise<GatewayResult<import('./preset-workflow').PreparedPreset>>
  savePreset(input: import('./preset-workflow').PresetSaveInput): Promise<GatewayResult<LibraryResource>>
}

export async function loadProjectLibrary(
  agentId: AgentId,
  adapters: AdapterRegistry,
  readLibrary: () => Promise<GatewayResult<LibraryCatalog>>,
  readPluginSource?: ReadPluginSource,
): Promise<GatewayResult<LibraryCatalog>> {
  const adapter = adapters.get(agentId)
  if (!adapter?.supportsLibraryResource) return { ok: false, error: { code: 'unsupported', params: { agentId } } }
  try {
    const result = await readLibrary()
    if (!result.ok) return result
    const catalog = { ...result.value, resources: result.value.resources.filter((resource) => adapter.supportsLibraryResource!(resource)) }
    return readPluginSource ? await resolvePluginLibraryIdentity(catalog, agentId, readPluginSource) : { ok: true, value: catalog }
  } catch {
    return { ok: false, error: { code: 'operationFailed', params: {} } }
  }
}

export function filterLibraryResources(resources: readonly LibraryResource[], kind: string, query: string, tag: string): LibraryResource[] {
  const search = query.trim().toLocaleLowerCase()
  const filtered = resources.filter((resource) => !resource.archivedAt && resource.kind === kind
    && (!tag || resource.tags.includes(tag))
    && (!search || [resource.name, resource.description, ...resource.tags].some((value) => value.toLocaleLowerCase().includes(search))))
  return kind === 'instruction' ? filtered.sort(compareResourceNames) : filtered
}

export function projectTokenEstimate(resources: readonly LibraryResource[]): number {
  // 只累计静态 Instruction；Plugin、MCP 与 Skill 的动态负载不计入。 / Count static instructions only, excluding dynamic resource loads.
  return resources.reduce((total, resource) => total + (resource.kind === 'instruction' ? resource.estimatedTokens : 0), 0)
}

export type ConfigurationLibraryServices = Omit<ProjectLibraryServices, 'inspectProjectClear' | 'clearProject'>

// 仅筛选选择器候选，完整 Catalog 继续用于 Lock、Preset 和配置写入。 / Filter picker candidates only; retain the full catalog for locks, presets and writes.
export function resourcePickerResources(config: import('../contracts/agent-config').AgentConfig, agentId: AgentId, resources: readonly LibraryResource[], scope: import('../contracts/project-write').ConfigurationScope = 'project'): LibraryResource[] {
  return resources.filter(resource => !resource.archivedAt && resource.access !== 'readOnly' && (resource.kind === 'preset' || resourceCapability(config, agentId, scope, resource.kind) !== undefined))
}


export async function loadInstructionDraft(path: string, agentId: AgentId, scope: import('../contracts/project-write').ConfigurationScope, adapters: AdapterRegistry, inspect: () => Promise<GatewayResult<import('../contracts/project-write').ProjectFile[]>>): Promise<GatewayResult<import('../contracts/project-write').ProjectFile>> {
  if (!managesResource(adapters, agentId, scope, 'instruction')) return { ok: false, error: { code: 'unsupported', params: {} } }
  const result = await inspect()
  if (!result.ok) return result
  const snapshot: import('../contracts/project-write').ProjectSnapshot = { input: { path, agentId, resources: [] }, files: result.value, projectId: '', lock: null, lockHash: null, resources: [] }
  const target = adapters.get(agentId)?.configurationResourcePaths?.(snapshot, scope, 'instruction/main')[0]
  const file = result.value.find(file => file.path === target)
  return file ? { ok: true, value: file } : { ok: false, error: { code: 'unsupported', params: {} } }
}

export async function loadInstructionFiles(path: string, agentId: AgentId, scope: import('../contracts/project-write').ConfigurationScope, adapters: AdapterRegistry, inspect: () => Promise<GatewayResult<import('../contracts/project-write').ProjectFile[]>>): Promise<GatewayResult<import('../contracts/project-write').ProjectFile[]>> {
  if (!managesResource(adapters, agentId, scope, 'instruction')) return { ok: true, value: [] }
  const result = await inspect()
  if (!result.ok) return result
  const adapter = adapters.get(agentId)
  const snapshot: import('../contracts/project-write').ProjectSnapshot = { input: { path, agentId, resources: [] }, files: result.value, projectId: '', lock: null, lockHash: null, resources: [] }
  const main = adapter?.configurationResourcePaths?.(snapshot, scope, 'instruction/main')[0]
  if (!main) return { ok: false, error: { code: 'unsupported', params: {} } }
  const targets = adapter?.instructionTypes?.flatMap(type => type.id !== 'main' && type.targets[scope] ? [type.targets[scope]!] : []) ?? []
  const primary = result.value.find(file => file.path === main) ?? { path: main, bytes: null, hash: null }
  return { ok: true, value: [primary, ...result.value.filter(file => file.path !== main && file.hash !== null && targets.some(target => instructionTargetMatches(file.path, target)))] }
}
