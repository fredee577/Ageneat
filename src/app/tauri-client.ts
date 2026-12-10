import { resolveSystemLocale } from '../domain/settings'
import type { ApiConfigurationTarget, ApiConfigurationRequest, ApiConfigurationPreview, ApiConfigurationResult } from '../contracts/api-configuration'
import type { SourceReference, SourceSnapshot } from '../contracts/source-snapshot'
import { invoke } from '@tauri-apps/api/core'
import type { ProjectListFilterSettings } from '../contracts/project-discovery'
import type { WindowSettings } from '../contracts/window-settings'
import type { ProjectUiState } from '../contracts/ui-state'
import { isDevelopmentDiagnostics } from './development-diagnostics'
import type { NativeGateway, GatewayResult } from '../application/ports/native-gateway'
import type { AgentDiscoveryRequest, AgentDiscoveryResult } from '../contracts/agent-discovery'
import type { AppError } from '../contracts/app-error'
import type { NativeScanRequest, NativeScanResult } from '../contracts/native-scan'
import type { NativeSharedSkillScanResult } from '../contracts/shared-skill-source'
import type { LocalFileReference } from '../contracts/local-file-action'
import type { NativeBackupRequest, NativeBackupResult, NativeRestoreBackupRequest, NativeRestoreBackupResult } from '../contracts/backup'
import type { NativeInstructionOrganizeRequest, NativeInstructionOrganizeResult, NativePrepareInstructionOrganizeRequest, NativePrepareInstructionOrganizeResult } from '../contracts/instruction-organize'
import type { NativeOrganizeSkillsRequest, NativeOrganizeSkillsResult, NativePrepareSkillOrganizeRequest, NativePrepareSkillOrganizeResult } from '../contracts/skill-organize'
import type { NativePrepareResourceOrganizeRequest, NativePrepareResourceOrganizeResult, NativeResourceOrganizeRequest, NativeResourceOrganizeResult } from '../contracts/resource-organize'
import type { NativeApplyNewInstructionRequest, NativeApplyNewInstructionResult, NativePrepareNewInstructionRequest, NativePrepareNewInstructionResult } from '../contracts/new-instruction'
import type { NativeDiscardPreparedBackupRequest, NativeInitializationStatus, NativeSetInitializationStatusRequest } from '../contracts/initialization'
import type { ApiKeyCreated, CreateManualApiKeyRequest, FetchApiModelsRequest, ApiModel } from '../contracts/api-key-registry'
import type { LatestVersionCheck, LatestVersionSource } from '../contracts/agent-version'

function isAppError(value: unknown): value is AppError {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<AppError>
  return typeof candidate.code === 'string' && typeof candidate.params === 'object' && candidate.params !== null
}

function toAppError(reason: unknown): AppError {
  if (isAppError(reason)) return reason
  if (typeof reason === 'string') {
    try {
      const parsed = JSON.parse(reason) as unknown
      if (isAppError(parsed)) return parsed
    } catch {
      return { code: 'unknown', diagnostic: isDevelopmentDiagnostics ? reason : undefined, params: {} }
    }
  }
  return { code: 'unknown', params: {} }
}

export class TauriNativeGateway implements NativeGateway {
  async prepareAgentApiSettings(agentId: string, revision: string, action: import('../contracts/agent-api-settings').AgentApiAction, projectPath?: string): Promise<GatewayResult<import('../contracts/agent-api-settings').AgentApiPreview>> {
    try { return { ok: true, value: await invoke('prepare_agent_api_settings', { agentId, revision, action, projectPath }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async readAgentApiSettings(agentId: string, projectPath?: string): Promise<GatewayResult<import('../contracts/agent-api-settings').AgentApiSettings>> {
    try { return { ok: true, value: await invoke('read_agent_api_settings', { agentId, projectPath }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async changeAgentApiSettings(agentId: string, revision: string, action: import('../contracts/agent-api-settings').AgentApiAction, confirmation?: string, projectPath?: string): Promise<GatewayResult<import('../contracts/agent-api-settings').AgentApiSettings>> {
    try { return { ok: true, value: await invoke('change_agent_api_settings', { agentId, revision, action, confirmation, projectPath }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async prepareApiConfiguration(request: ApiConfigurationRequest): Promise<GatewayResult<ApiConfigurationPreview>> {
    try { return { ok: true, value: await invoke('prepare_api_configuration', { request }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async applyApiConfiguration(preview: ApiConfigurationPreview): Promise<GatewayResult<ApiConfigurationResult>> {
    try { return { ok: true, value: await invoke('apply_api_configuration', { preview }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async recoverApiConfiguration(target: ApiConfigurationTarget): Promise<GatewayResult<void>> {
    try { await invoke('recover_api_configuration', { target }); return { ok: true, value: undefined } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async readAgentSettings(agentId: import('../domain/agent').ExecutableAgentId): Promise<GatewayResult<import('../contracts/project-write').ProjectFile>> {
    try { return { ok: true, value: await invoke('read_agent_settings', { agentId }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async writeAgentSettings(request: import('../contracts/agent-settings').AgentSettingsWrite): Promise<GatewayResult<import('../contracts/project-write').ProjectFile>> {
    try { return { ok: true, value: await invoke('write_agent_settings', { request }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async listApiKeys(): Promise<GatewayResult<import('../contracts/api-key-registry').ApiKeySummary[]>> {
    try { return { ok: true, value: await invoke('list_api_keys') } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async updateApiKeyName(recordId: string, name: string): Promise<GatewayResult<string>> {
    try { return { ok: true, value: await invoke('update_api_key_name', { recordId, name }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async updateApiKeyNote(recordId: string, note: string): Promise<GatewayResult<string>> {
    try { return { ok: true, value: await invoke('update_api_key_note', { recordId, note }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async readApiKeyValue(recordId: string): Promise<GatewayResult<string>> {
    try { return { ok: true, value: await invoke('read_api_key_value', { recordId }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async apiKeyExists(value: string): Promise<GatewayResult<boolean>> {
    try { return { ok: true, value: await invoke('api_key_exists', { value }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async fetchNativeModelCatalog(agentId: string, serviceId: string): Promise<GatewayResult<import('../contracts/api-configuration').NativeModelCatalogResult>> {
    try { return { ok: true, value: await invoke('fetch_native_model_catalog', { agentId, serviceId }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async fetchApiModels(request: FetchApiModelsRequest): Promise<GatewayResult<ApiModel[]>> {
    try { return { ok: true, value: await invoke('fetch_api_models', { request }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async createManualApiKey(request: CreateManualApiKeyRequest): Promise<GatewayResult<ApiKeyCreated>> {
    try { return { ok: true, value: await invoke<ApiKeyCreated>('create_manual_api_key', { request }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  isProjectManaged(path: string, agentId: import('../domain/agent').AgentId): Promise<boolean> { return invoke('is_project_managed', { path, agentId }) }
  async projectGitInfoExcludeAvailable(path: string): Promise<GatewayResult<boolean>> {
    try { return { ok: true, value: await invoke('project_git_info_exclude_available', { path }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  readSession(reference: import('../contracts/project-session').SessionReference): Promise<import('../contracts/project-session').SessionSnapshot> { return invoke('read_session', { reference }) }
  deleteSession(request: Parameters<import('../contracts/project-session').SessionGateway['deleteSession']>[0]): Promise<void> { return invoke('delete_session', { request }) }
  openSessionLink(request: { reference: import('../contracts/project-session').SessionReference; url: string }): Promise<void> { return invoke('open_session_link', { request }) }
  launchSession(request: Parameters<import('../contracts/project-session').SessionGateway['launchSession']>[0]): Promise<void> { return invoke('launch_session', { request }) }
  launchNewProjectSession(request: import('../contracts/project-session').NewProjectSessionRequest): Promise<void> { return invoke('launch_new_project_session', { request }) }
  async launchInitialSession(request: import('../contracts/initial-session').InitialSessionRequest): Promise<GatewayResult<void>> {
    try { await invoke('launch_initial_session', { path: request.path, agentId: request.agentId }); return { ok: true, value: undefined } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  readProjectHistory(request: import('../contracts/project-discovery').ProjectHistoryRequest): Promise<import('../contracts/project-discovery').ProjectHistorySnapshot> {
    return invoke('read_project_history', { request })
  }
  async prepareInitialAgentLock(request: import('../contracts/project-write').AgentConfigurationInput): Promise<GatewayResult<import('../contracts/project-write').ProjectSnapshot>> {
    try { return { ok: true, value: await invoke('prepare_initial_agent_lock', { request }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async createInitialAgentLock(request: import('../contracts/project-write').InitialAgentLockRequest): Promise<GatewayResult<void>> {
    try { await invoke('create_initial_agent_lock', { request }); return { ok: true, value: undefined } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async discoverSharedSkills(): Promise<GatewayResult<import('../contracts/shared-skills').SharedSkillDiscovery>> {
    try { return { ok: true, value: await invoke('discover_shared_skills') } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async inspectSharedSkillLinks(request: import('../contracts/project-write').ProjectPlan): Promise<GatewayResult<import('../contracts/shared-skills').SharedSkillLinkedRemoval[]>> {
    try { return { ok: true, value: await invoke('inspect_shared_skill_links', { request }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readSharedSkills(): Promise<GatewayResult<import('../contracts/shared-skills').SharedSkillsOverview>> {
    try { return { ok: true, value: await invoke('read_shared_skills') } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async prepareSharedSkills(request: import('../contracts/project-write').ProjectInput): Promise<GatewayResult<import('../contracts/project-write').ProjectSnapshot>> {
    try { return { ok: true, value: await invoke('prepare_shared_skills', { request }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async applySharedSkills(request: import('../contracts/project-write').ProjectPlan, links: import('../contracts/shared-skills').SharedSkillLinkedRemoval[]): Promise<GatewayResult<import('../contracts/project-write').ProjectWriteResult>> {
    try { return { ok: true, value: await invoke('apply_shared_skills', { request, links }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async initializeSharedSkills(): Promise<GatewayResult<void>> {
    try { return { ok: true, value: await invoke('initialize_shared_skills') } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async pendingSharedSkills(): Promise<GatewayResult<import('../contracts/project-write').PendingProject | null>> {
    try { return { ok: true, value: await invoke('pending_shared_skills') } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async resumeSharedSkills(automatic?: boolean): Promise<GatewayResult<import('../contracts/project-write').ProjectWriteResult>> {
    try { return { ok: true, value: await invoke('resume_shared_skills', { automatic: automatic ?? false }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async autoManageUser(request: import('../contracts/project-auto-manage').AutoManageRequest): Promise<GatewayResult<number>> {
    try { return { ok: true, value: await invoke('auto_manage_user', { request }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async autoManageProject(request: import('../contracts/project-auto-manage').AutoManageRequest): Promise<GatewayResult<number>> {
    try { return { ok: true, value: await invoke('auto_manage_project', { request }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async ensureAgentLock(agentId: import('../domain/agent').AgentId): Promise<GatewayResult<import('../contracts/project-write').AgentLock>> {
    try { return { ok: true, value: await invoke('ensure_agent_lock', { agentId }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async readAgentLock(agentId: import('../domain/agent').AgentId): Promise<GatewayResult<import('../contracts/project-write').AgentLock | null>> {
    try { return { ok: true, value: await invoke('read_agent_lock', { agentId }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async readResourcePreview(request: import('../contracts/resource-preview').ResourcePreviewRequest): Promise<GatewayResult<import('../contracts/resource-preview').ResourcePreviewDocument>> {
    try { return { ok: true, value: await invoke('read_resource_preview', { request }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readSkillDisplayMetrics(request: import('../contracts/project-auto-import').AutoImportRequest, userScope: boolean, paths: string[]): Promise<GatewayResult<Record<string, import('../contracts/library').SkillDisplayMetrics>>> {
    try { return { ok: true, value: await invoke('read_skill_display_metrics', { request, userScope, paths }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async discoverConfigurationResources(request: import('../contracts/project-auto-import').AutoImportRequest, userScope: boolean, lockOnly = false): Promise<GatewayResult<import('../contracts/project-auto-import').AutoImportScan>> {
    try { return { ok: true, value: await invoke('discover_configuration_resources', { request, userScope, lockOnly }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async autoRelinkSkills(request: import('../contracts/auto-relink').AutoRelinkRequest): Promise<GatewayResult<import('../contracts/auto-relink').RelinkedSkill[]>> {
    try { return { ok: true, value: await invoke('auto_relink_skills', { request }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async scanProjectImports(request: import('../contracts/project-auto-import').AutoImportRequest): Promise<GatewayResult<import('../contracts/project-auto-import').AutoImportScan>> {
    try { return { ok: true, value: await invoke('scan_project_imports', { request }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async importProjectResource(path: string, agentId: import('../domain/agent').AgentId, candidate: import('../contracts/project-auto-import').AutoImportCandidate): Promise<GatewayResult<boolean>> {
    const { kind, name, resourceId, path: sourcePath } = candidate
    try { return { ok: true, value: await invoke('import_project_resource', { path, agentId, candidate: { kind, name, resourceId, path: sourcePath } }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async scanUserImports(request: import('../contracts/project-auto-import').AutoImportRequest): Promise<GatewayResult<import('../contracts/project-auto-import').AutoImportScan>> {
    try { return { ok: true, value: await invoke('scan_user_imports', { request }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async importUserResource(agentId: import('../domain/agent').AgentId, candidate: import('../contracts/project-auto-import').AutoImportCandidate): Promise<GatewayResult<boolean>> {
    const { kind, name, resourceId, path } = candidate
    try { return { ok: true, value: await invoke('import_user_resource', { agentId, candidate: { kind, name, resourceId, path } }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async inspectAgentResources(agentId: import('../domain/agent').AgentId): Promise<GatewayResult<import('../contracts/project-existing').ProjectResourceInspection>> {
    try { return { ok: true, value: await invoke('inspect_agent_resources', { agentId }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async inspectAutoManageResources(path: string, agentId: import('../domain/agent').AgentId, userScope = false): Promise<GatewayResult<import('../contracts/project-existing').ProjectResourceInspection>> {
    try { return { ok: true, value: await invoke('inspect_auto_manage_resources', { path, agentId, userScope }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async inspectProjectResources(path: string, agentId: import('../domain/agent').AgentId): Promise<GatewayResult<import('../contracts/project-existing').ProjectResourceInspection>> {
    try { return { ok: true, value: await invoke('inspect_project_resources', { path, agentId }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async inspectConfiguration(path: string, agentId: import('../domain/agent').AgentId, scope: import('../contracts/project-write').ConfigurationScope, includeSkills = true): Promise<GatewayResult<import('../contracts/project-write').ProjectFile[]>> {
    try { return { ok: true, value: await invoke('inspect_configuration', { path, agentId, scope, includeSkills }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async prepareAgentConfiguration(request: import('../contracts/project-write').AgentConfigurationInput): Promise<GatewayResult<import('../contracts/project-write').ProjectSnapshot>> {
    try { return { ok: true, value: await invoke('prepare_agent_configuration', { request }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async applyAgentConfiguration(request: import('../contracts/project-write').ProjectPlan): Promise<GatewayResult<import('../contracts/project-write').ProjectWriteResult>> {
    try { return { ok: true, value: await invoke('apply_agent_configuration', { request }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async pendingAgentConfiguration(agentId: import('../domain/agent').AgentId): Promise<GatewayResult<import('../contracts/project-write').PendingProject | null>> {
    try { return { ok: true, value: await invoke('pending_agent_configuration', { agentId }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async resumeAgentConfiguration(agentId: import('../domain/agent').AgentId): Promise<GatewayResult<import('../contracts/project-write').ProjectWriteResult>> {
    try { return { ok: true, value: await invoke('resume_agent_configuration', { agentId }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }
  async prepareProject(request: import('../contracts/project-write').ProjectInput): Promise<GatewayResult<import('../contracts/project-write').ProjectSnapshot>> {
    try { return { ok: true, value: await invoke('prepare_project', { request }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async applyProject(request: import('../contracts/project-write').ProjectPlan): Promise<GatewayResult<import('../contracts/project-write').ProjectWriteResult>> {
    try { return { ok: true, value: await invoke('apply_project', { request }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async pendingProject(path: string): Promise<GatewayResult<import('../contracts/project-write').PendingProject | null>> {
    try { return { ok: true, value: await invoke('pending_project', { path }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async resumeProject(path: string): Promise<GatewayResult<import('../contracts/project-write').ProjectWriteResult>> {
    try { return { ok: true, value: await invoke('resume_project', { path }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async inspectProjectClear(request: import('../contracts/project-write').ProjectClearRequest): Promise<GatewayResult<import('../contracts/project-write').ProjectClearCheck>> {
    try { return { ok: true, value: await invoke('inspect_project_clear', { request }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async clearProject(request: import('../contracts/project-write').ProjectClearRequest, mode: import('../contracts/project-write').ProjectClearMode, plan?: import('../contracts/project-write').ProjectClearPlan): Promise<GatewayResult<import('../contracts/project-write').ProjectClearResult>> {
    try { return { ok: true, value: await invoke('clear_project', { request, mode, plan }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async removeLibraryEntry(resourceId: string): Promise<GatewayResult<void>> {
    try { await invoke('remove_library_entry', { resourceId }); return { ok: true, value: undefined } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async updatePresetDetails(request: import('../contracts/preset').UpdatePresetDetailsRequest): Promise<GatewayResult<import('../contracts/library').LibraryResource>> {
    try { return { ok: true, value: await invoke('update_preset_details', { request }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async removeReadonlyPresetReferences(resourceId: string, expectedChecksum: string): Promise<GatewayResult<import('../contracts/library').LibraryResource>> {
    try { return { ok: true, value: await invoke('remove_readonly_preset_references', { resourceId, expectedChecksum }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async savePreset(request: import('../contracts/preset').SavePresetRequest): Promise<GatewayResult<import('../contracts/library').LibraryResource>> {
    try { return { ok: true, value: await invoke('save_preset', { request }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async inspectMcpImport(body: string): Promise<GatewayResult<import('../contracts/library-instruction').McpImportInspection>> {
    try { return { ok: true, value: await invoke('inspect_mcp_import', { body }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async createLibraryMcp(request: import('../contracts/library-instruction').CreateInstructionRequest): Promise<GatewayResult<string>> {
    try { return { ok: true, value: await invoke('create_library_mcp', { request }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readLibraryMcp(resourceId: string, path: string): Promise<GatewayResult<import('../contracts/library-instruction').InstructionDocument>> {
    try { return { ok: true, value: await invoke('read_library_mcp', { resourceId, path }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async saveLibraryMcpTools(request: Parameters<NonNullable<import('../application/ports/native-gateway').NativeGateway['saveLibraryMcpTools']>>[0]): Promise<GatewayResult<import('../contracts/library-instruction').InstructionDocument>> {
    try { return { ok: true, value: await invoke('save_library_mcp_tools', { request }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async saveLibraryMcp(request: import('../contracts/library-instruction').SaveInstructionRequest): Promise<GatewayResult<import('../contracts/library-instruction').InstructionDocument>> {
    try { return { ok: true, value: await invoke('save_library_mcp', { request }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async prepareDeleteLibraryInstruction(resourceId: string, path: string): Promise<GatewayResult<import('../contracts/library-instruction').InstructionDeletePreview>> {
    try { return { ok: true, value: await invoke('prepare_delete_library_instruction', { resourceId, path }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async deleteLibraryInstruction(request: import('../contracts/library-instruction').DeleteInstructionRequest): Promise<GatewayResult<void>> {
    try { await invoke('delete_library_instruction', { request }); return { ok: true, value: undefined } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readPreferences(): Promise<GatewayResult<import('../contracts/preferences').Preferences>> {
    try { return { ok: true, value: await invoke('read_preferences', { systemLocale: resolveSystemLocale(typeof navigator === 'undefined' ? '' : navigator.language) }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async savePreferences(preferences: import('../contracts/preferences').Preferences): Promise<GatewayResult<import('../contracts/preferences').Preferences>> {
    try { return { ok: true, value: await invoke('save_preferences', { preferences }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readLibraryInstruction(resourceId: string, path: string): Promise<GatewayResult<import('../contracts/library-instruction').InstructionDocument>> {
    try { return { ok: true, value: await invoke('read_library_instruction', { resourceId, path }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async createLibraryInstruction(request: import('../contracts/library-instruction').CreateInstructionRequest): Promise<GatewayResult<string>> {
    try { return { ok: true, value: await invoke('create_library_instruction', { request }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async saveLibraryInstruction(request: import('../contracts/library-instruction').SaveInstructionRequest): Promise<GatewayResult<import('../contracts/library-instruction').InstructionDocument>> {
    try { return { ok: true, value: await invoke('save_library_instruction', { request }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async copyLibrarySkill(request: import('../contracts/resource-copy').ResourceCopyRequest): Promise<GatewayResult<import('../contracts/resource-copy').ResourceCopyResult>> {
    try { return { ok: true, value: await invoke('copy_library_skill', { request }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async copyLibraryMcp(request: import('../contracts/resource-copy').ResourceCopyRequest): Promise<GatewayResult<import('../contracts/resource-copy').ResourceCopyResult>> {
    try { return { ok: true, value: await invoke('copy_library_mcp', { request }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async saveLibraryTags(request: import('../contracts/library').SaveLibraryTagsRequest): Promise<GatewayResult<string[]>> {
    try { return { ok: true, value: await invoke('save_library_tags', { request }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }

  async readPluginSource(resourceId: string, path: string): Promise<GatewayResult<import('../contracts/plugin-files').PluginSource>> {
    try { return { ok: true, value: await invoke('read_plugin_source', { resourceId, path }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readPluginInventory(request: import('../contracts/plugin-children').PluginInventoryRequest): Promise<GatewayResult<import('../contracts/plugin-children').PluginInventory>> {
    try { return { ok: true, value: await invoke('read_plugin_inventory', { request }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readNativePluginTree(agentId: import('../domain/agent').AgentId, path: string): Promise<GatewayResult<import('../contracts/plugin-files').PluginFiles>> {
    try { return { ok: true, value: await invoke('read_native_plugin_tree', { agentId, path }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async renameNativeInstruction(request: import('../contracts/instruction-overview').NativeInstructionRename): Promise<GatewayResult<string>> {
    try { return { ok: true, value: await invoke('rename_native_instruction', { request }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readNativeMcp(request: import('../contracts/native-mcp').NativeMcpTarget): Promise<GatewayResult<import('../contracts/project-write').ProjectFile>> {
    try { return { ok: true, value: await invoke('read_native_mcp', { request }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async saveNativeMcp(request: import('../contracts/native-mcp').NativeMcpWrite): Promise<GatewayResult<import('../contracts/project-write').ProjectFile>> {
    try { return { ok: true, value: await invoke('save_native_mcp', { request }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readNativeInstruction(request: import('../contracts/instruction-overview').NativeInstructionTarget): Promise<GatewayResult<import('../contracts/library-instruction').InstructionDocument>> {
    try { return { ok: true, value: await invoke('read_native_instruction', { request }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async saveNativeInstruction(request: import('../contracts/instruction-overview').NativeInstructionSave): Promise<GatewayResult<import('../contracts/library-instruction').InstructionDocument>> {
    try { return { ok: true, value: await invoke('save_native_instruction', { request }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readInstructionOverview(request: import('../contracts/instruction-overview').InstructionOverviewRequest): Promise<GatewayResult<import('../contracts/instruction-overview').InstructionOverviewFile[]>> {
    try { return { ok: true, value: await invoke('read_instruction_overview', { request }) } } catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readLibraryTree(resourceId: string, path: string): Promise<GatewayResult<import('../contracts/library').LibraryTree>> {
    try { return { ok: true, value: await invoke('read_library_tree', { resourceId, path }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }

  async readResourceUsage(): Promise<GatewayResult<import('../contracts/resource-usage').ResourceUsageSnapshot>> {
    try { return { ok: true, value: await invoke('read_resource_usage') } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }

  async setLibraryArchive(resourceId: string, archived: boolean): Promise<GatewayResult<import('../contracts/library-archive').LibraryArchive>> {
    try { return { ok: true, value: await invoke('set_library_archive', { resourceId, archived }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }

  async prepareDeleteLibrarySkill(resourceId: string): Promise<GatewayResult<import('../contracts/resource-delete').ResourceDeletePreview>> {
    try { return { ok: true, value: await invoke('prepare_delete_library_skill', { resourceId }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async prepareDeleteLibraryMcp(resourceId: string): Promise<GatewayResult<import('../contracts/resource-delete').ResourceDeletePreview>> {
    try { return { ok: true, value: await invoke('prepare_delete_library_mcp', { resourceId }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async prepareDeleteLibraryPlugin(resourceId: string): Promise<GatewayResult<import('../contracts/resource-delete').ResourceDeletePreview>> {
    try { return { ok: true, value: await invoke('prepare_delete_library_plugin', { resourceId }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async deleteLibrarySkill(request: import('../contracts/resource-delete').ResourceDeleteRequest): Promise<GatewayResult<void>> {
    try { await invoke('delete_library_skill', { request }); return { ok: true, value: undefined } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async deleteLibraryMcp(request: import('../contracts/resource-delete').ResourceDeleteRequest): Promise<GatewayResult<void>> {
    try { await invoke('delete_library_mcp', { request }); return { ok: true, value: undefined } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async deleteLibraryPlugin(request: import('../contracts/resource-delete').ResourceDeleteRequest): Promise<GatewayResult<void>> {
    try { await invoke('delete_library_plugin', { request }); return { ok: true, value: undefined } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async saveLibraryNote(request: import('../contracts/library').SaveLibraryNoteRequest): Promise<GatewayResult<string>> {
    try { return { ok: true, value: await invoke('save_library_note', { request }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readLibrary(): Promise<GatewayResult<import('../contracts/library').LibraryCatalog>> {
    try {
      const [catalog, archive] = await Promise.all([
        invoke<import('../contracts/library').LibraryCatalog>('read_library'),
        invoke<import('../contracts/library-archive').LibraryArchive>('read_library_archive'),
      ])
      return { ok: true, value: { ...catalog, archive, resources: catalog.resources.map(resource => ({ ...resource, archivedAt: archive.entries[resource.id]?.archivedAt })) } }
    }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async validateProjectFolder(path: string): Promise<GatewayResult<void>> {
    try { await invoke('validate_project_folder', { path }); return { ok: true, value: undefined } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }

  async removeConfigurationReferences(path: string, agentId: import('../domain/agent').AgentId, scope: 'project' | 'user', resourceIds: string[], expectedUpdatedAt: string): Promise<GatewayResult<void>> {
    try { await invoke('remove_configuration_references', { path, agentId, scope, resourceIds, expectedUpdatedAt }); return { ok: true, value: undefined } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async readProjectLock(path: string, agentId: import('../domain/agent').AgentId): Promise<GatewayResult<import('../contracts/project-write').ProjectLock | null>> {
    try { return { ok: true, value: await invoke('read_project_lock', { path, agentId }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async readSourceSnapshots(request: SourceReference[]): Promise<GatewayResult<SourceSnapshot[]>> {
    try { return { ok: true, value: await invoke<SourceSnapshot[]>('read_source_snapshots', { request }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async createUserBackup(request: NativeBackupRequest): Promise<GatewayResult<NativeBackupResult>> {
    try {
      const value = await invoke<NativeBackupResult>('create_user_backup', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async restoreBackup(request: NativeRestoreBackupRequest): Promise<GatewayResult<NativeRestoreBackupResult>> {
    try {
      const value = await invoke<NativeRestoreBackupResult>('restore_backup', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async organizeInstructions(request: NativeInstructionOrganizeRequest): Promise<GatewayResult<NativeInstructionOrganizeResult>> {
    try {
      const value = await invoke<NativeInstructionOrganizeResult>('organize_instructions', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async prepareInstructions(request: NativePrepareInstructionOrganizeRequest): Promise<GatewayResult<NativePrepareInstructionOrganizeResult>> {
    try {
      const value = await invoke<NativePrepareInstructionOrganizeResult>('prepare_instructions', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async prepareSkills(request: NativePrepareSkillOrganizeRequest): Promise<GatewayResult<NativePrepareSkillOrganizeResult>> {
    try {
      const value = await invoke<NativePrepareSkillOrganizeResult>('prepare_skills', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async organizeSkills(request: NativeOrganizeSkillsRequest): Promise<GatewayResult<NativeOrganizeSkillsResult>> {
    try {
      const value = await invoke<NativeOrganizeSkillsResult>('organize_skills', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async prepareResources(request: NativePrepareResourceOrganizeRequest): Promise<GatewayResult<NativePrepareResourceOrganizeResult>> {
    try {
      const value = await invoke<NativePrepareResourceOrganizeResult>('prepare_resources', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async organizeResources(request: NativeResourceOrganizeRequest): Promise<GatewayResult<NativeResourceOrganizeResult>> {
    try {
      const value = await invoke<NativeResourceOrganizeResult>('organize_resources', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async prepareNewInstruction(request: NativePrepareNewInstructionRequest): Promise<GatewayResult<NativePrepareNewInstructionResult>> {
    try {
      const value = await invoke<NativePrepareNewInstructionResult>('prepare_new_instruction', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async applyNewInstruction(request: NativeApplyNewInstructionRequest): Promise<GatewayResult<NativeApplyNewInstructionResult>> {
    try {
      const value = await invoke<NativeApplyNewInstructionResult>('apply_new_instruction', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async initializeAgeneatData(): Promise<GatewayResult<void>> {
    try {
      await invoke('initialize_ageneat_data')
      return { ok: true, value: undefined }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async readAutoImportIgnoredResources(): Promise<GatewayResult<string[]>> {
    try { return { ok: true, value: await invoke<string[]>('read_auto_import_ignored_resources') } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async readResourcePolicy(): Promise<GatewayResult<unknown>> {
    try { return { ok: true, value: await invoke<unknown>('read_resource_policy') } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async readProjectListFilters(): Promise<GatewayResult<ProjectListFilterSettings>> {
    try { return { ok: true, value: await invoke<ProjectListFilterSettings>('read_project_list_filters') } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async saveProjectListFilters(settings: ProjectListFilterSettings): Promise<GatewayResult<ProjectListFilterSettings>> {
    try { return { ok: true, value: await invoke<ProjectListFilterSettings>('save_project_list_filters', { settings }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async setLibraryArchiveConfirmation(skip: boolean): Promise<GatewayResult<import('../contracts/ui-state').LibraryUiState>> {
    try { return { ok: true, value: await invoke('set_library_archive_confirmation', { skip }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readLibraryUiState(): Promise<GatewayResult<import('../contracts/ui-state').LibraryUiState>> {
    try { return { ok: true, value: await invoke('read_library_ui_state') } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async setLibraryPin(resourceId: string, pinned: boolean): Promise<GatewayResult<import('../contracts/ui-state').LibraryUiState>> {
    try { return { ok: true, value: await invoke('set_library_pin', { resourceId, pinned }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async addMissingUserPlugins(request: import('../contracts/missing-user-plugins').AddMissingUserPluginsRequest): Promise<GatewayResult<void>> {
    try { await invoke('add_missing_user_plugins', { request }); return { ok: true, value: undefined } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readUserPluginPromptDismissed(agentId: import('../domain/agent').AgentId): Promise<GatewayResult<boolean>> {
    try { return { ok: true, value: await invoke('read_user_plugin_prompt_dismissed', { agentId }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async dismissUserPluginPrompt(agentId: import('../domain/agent').AgentId): Promise<GatewayResult<void>> {
    try { await invoke('dismiss_user_plugin_prompt', { agentId }); return { ok: true, value: undefined } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readUserPluginConfiguration(agentId: import('../domain/agent').AgentId): Promise<GatewayResult<import('../application/user-plugin').UserPluginConfiguration>> {
    try { return { ok: true, value: await invoke('read_user_plugin_configuration', { agentId }) } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async writeUserPlugin(request: import('../contracts/project-plugin').ProjectPluginWrite): Promise<GatewayResult<void>> {
    try { await invoke('write_user_plugin', { request }); return { ok: true, value: undefined } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async writeProjectPlugin(request: import('../contracts/project-plugin').ProjectPluginWrite): Promise<GatewayResult<void>> {
    try { await invoke('write_project_plugin', { request }); return { ok: true, value: undefined } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async readProjectUiState(): Promise<GatewayResult<ProjectUiState>> {
    try { return { ok: true, value: await invoke<ProjectUiState>('read_project_ui_state') } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async saveProjectUiState(state: ProjectUiState): Promise<GatewayResult<ProjectUiState>> {
    try { return { ok: true, value: await invoke<ProjectUiState>('save_project_ui_state', { state }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async readWindowSettings(): Promise<GatewayResult<WindowSettings>> {
    try { return { ok: true, value: await invoke<WindowSettings>('read_window_settings') } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async saveWindowSettings(settings: WindowSettings): Promise<GatewayResult<WindowSettings>> {
    try { return { ok: true, value: await invoke<WindowSettings>('save_window_settings', { settings }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async getInitializationStatus(): Promise<GatewayResult<NativeInitializationStatus>> {
    try {
      const value = await invoke<NativeInitializationStatus>('get_initialization_status')
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async setInitializationStatus(request: NativeSetInitializationStatusRequest): Promise<GatewayResult<NativeInitializationStatus>> {
    try {
      const value = await invoke<NativeInitializationStatus>('set_initialization_status', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async discardPreparedBackup(request: NativeDiscardPreparedBackupRequest): Promise<GatewayResult<NativeInitializationStatus>> {
    try {
      const value = await invoke<NativeInitializationStatus>('discard_prepared_backup', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async recoverInterruptedInitialization(): Promise<GatewayResult<NativeInitializationStatus>> {
    try {
      const value = await invoke<NativeInitializationStatus>('recover_interrupted_initialization')
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async completeInitialization(): Promise<GatewayResult<void>> {
    try {
      await invoke('complete_initialization')
      return { ok: true, value: undefined }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async readAgentInstallations(): Promise<GatewayResult<import('../contracts/agent-discovery').AgentInstallations>> {
    try { return { ok: true, value: await invoke('read_agent_installations') } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }

  async saveAgentInstallations(settings: import('../contracts/agent-discovery').AgentInstallations): Promise<GatewayResult<void>> {
    try {
      await invoke('save_agent_installations', { settings })
      return { ok: true, value: undefined }
    } catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async importLibraryOnly(request: import('../contracts/library-only').LibraryOnlyRequest): Promise<GatewayResult<void>> {
    try { await invoke('import_library_only', { request }); return { ok: true, value: undefined } }
    catch (error) { return { ok: false, error: toAppError(error) } }
  }
  async checkLatestVersion(source: LatestVersionSource): Promise<GatewayResult<LatestVersionCheck>> {
    try { return { ok: true, value: await invoke<LatestVersionCheck>('check_latest_version', { source }) } }
    catch (reason) { return { ok: false, error: toAppError(reason) } }
  }

  async discoverAgents(request: AgentDiscoveryRequest): Promise<GatewayResult<AgentDiscoveryResult>> {
    try {
      const value = await invoke<AgentDiscoveryResult>('discover_agents', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async scanUserResources(request: NativeScanRequest): Promise<GatewayResult<NativeScanResult>> {
    try {
      const value = await invoke<NativeScanResult>('scan_user_resources', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async scanSharedSkills(request: NativeScanRequest): Promise<GatewayResult<NativeSharedSkillScanResult>> {
    try {
      const value = await invoke<NativeSharedSkillScanResult>('scan_shared_skills', { request })
      return { ok: true, value }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async revealLocalFile(reference: LocalFileReference): Promise<GatewayResult<void>> {
    try {
      await invoke('reveal_local_file', { reference })
      return { ok: true, value: undefined }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }

  async openLocalFile(reference: LocalFileReference): Promise<GatewayResult<void>> {
    try {
      await invoke('open_local_file', { reference })
      return { ok: true, value: undefined }
    } catch (reason) {
      return { ok: false, error: toAppError(reason) }
    }
  }
}
