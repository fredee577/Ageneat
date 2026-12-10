import type { SourceReference, SourceSnapshot } from '../../contracts/source-snapshot'
import type { AgentDiscoveryRequest, AgentDiscoveryResult } from '../../contracts/agent-discovery'
import type { AppError } from '../../contracts/app-error'
import type { NativeScanRequest, NativeScanResult } from '../../contracts/native-scan'
import type { NativeSharedSkillScanResult } from '../../contracts/shared-skill-source'
import type { LocalFileReference } from '../../contracts/local-file-action'
import type { NativeBackupRequest, NativeBackupResult, NativeRestoreBackupRequest, NativeRestoreBackupResult } from '../../contracts/backup'
import type { NativeInstructionOrganizeRequest, NativeInstructionOrganizeResult, NativePrepareInstructionOrganizeRequest, NativePrepareInstructionOrganizeResult } from '../../contracts/instruction-organize'
import type { NativeOrganizeSkillsRequest, NativeOrganizeSkillsResult, NativePrepareSkillOrganizeRequest, NativePrepareSkillOrganizeResult } from '../../contracts/skill-organize'
import type { NativePrepareResourceOrganizeRequest, NativePrepareResourceOrganizeResult, NativeResourceOrganizeRequest, NativeResourceOrganizeResult } from '../../contracts/resource-organize'
import type { NativeApplyNewInstructionRequest, NativeApplyNewInstructionResult, NativePrepareNewInstructionRequest, NativePrepareNewInstructionResult } from '../../contracts/new-instruction'
import type { NativeDiscardPreparedBackupRequest, NativeInitializationStatus, NativeSetInitializationStatusRequest } from '../../contracts/initialization'
import type { ProjectListFilterSettings } from '../../contracts/project-discovery'
import type { WindowSettings } from '../../contracts/window-settings'
import type { ProjectUiState } from '../../contracts/ui-state'
import type { ApiKeyCreated, CreateManualApiKeyRequest, FetchApiModelsRequest, ApiModel } from '../../contracts/api-key-registry'
import type { LatestVersionCheck, LatestVersionSource } from '../../contracts/agent-version'

export type GatewayResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: AppError }

export interface NativeGateway {
  prepareAgentApiSettings?(agentId: string, revision: string, action: import('../../contracts/agent-api-settings').AgentApiAction, projectPath?: string): Promise<GatewayResult<import('../../contracts/agent-api-settings').AgentApiPreview>>
  readAgentApiSettings?(agentId: string, projectPath?: string): Promise<GatewayResult<import('../../contracts/agent-api-settings').AgentApiSettings>>
  changeAgentApiSettings?(agentId: string, revision: string, action: import('../../contracts/agent-api-settings').AgentApiAction, confirmation?: string, projectPath?: string): Promise<GatewayResult<import('../../contracts/agent-api-settings').AgentApiSettings>>
  prepareApiConfiguration?(request: import('../../contracts/api-configuration').ApiConfigurationRequest): Promise<GatewayResult<import('../../contracts/api-configuration').ApiConfigurationPreview>>
  applyApiConfiguration?(request: import('../../contracts/api-configuration').ApiConfigurationPreview): Promise<GatewayResult<import('../../contracts/api-configuration').ApiConfigurationResult>>
  recoverApiConfiguration?(request: import('../../contracts/api-configuration').ApiConfigurationTarget): Promise<GatewayResult<void>>

  prepareDeleteLibrarySkill?(resourceId: string): Promise<GatewayResult<import('../../contracts/resource-delete').ResourceDeletePreview>>
  prepareDeleteLibraryMcp?(resourceId: string): Promise<GatewayResult<import('../../contracts/resource-delete').ResourceDeletePreview>>
  prepareDeleteLibraryPlugin?(resourceId: string): Promise<GatewayResult<import('../../contracts/resource-delete').ResourceDeletePreview>>
  deleteLibrarySkill?(request: import('../../contracts/resource-delete').ResourceDeleteRequest): Promise<GatewayResult<void>>
  deleteLibraryMcp?(request: import('../../contracts/resource-delete').ResourceDeleteRequest): Promise<GatewayResult<void>>
  deleteLibraryPlugin?(request: import('../../contracts/resource-delete').ResourceDeleteRequest): Promise<GatewayResult<void>>
  setLibraryArchive?(resourceId: string, archived: boolean): Promise<GatewayResult<import('../../contracts/library-archive').LibraryArchive>>
  discoverSharedSkills?(): Promise<GatewayResult<import('../../contracts/shared-skills').SharedSkillDiscovery>>
  inspectSharedSkillLinks?(plan: import('../../contracts/project-write').ProjectPlan): Promise<GatewayResult<import('../../contracts/shared-skills').SharedSkillLinkedRemoval[]>>
  readSharedSkills?(): Promise<GatewayResult<import('../../contracts/shared-skills').SharedSkillsOverview>>
  prepareSharedSkills?(input: import('../../contracts/project-write').ProjectInput): Promise<GatewayResult<import('../../contracts/project-write').ProjectSnapshot>>
  applySharedSkills?(plan: import('../../contracts/project-write').ProjectPlan, links: import('../../contracts/shared-skills').SharedSkillLinkedRemoval[]): Promise<GatewayResult<import('../../contracts/project-write').ProjectWriteResult>>
  initializeSharedSkills?(): Promise<GatewayResult<void>>
  pendingSharedSkills?(): Promise<GatewayResult<import('../../contracts/project-write').PendingProject | null>>
  resumeSharedSkills?(automatic?: boolean): Promise<GatewayResult<import('../../contracts/project-write').ProjectWriteResult>>
  readAgentSettings?(agentId: import('../../domain/agent').ExecutableAgentId): Promise<GatewayResult<import('../../contracts/project-write').ProjectFile>>
  writeAgentSettings?(request: import('../../contracts/agent-settings').AgentSettingsWrite): Promise<GatewayResult<import('../../contracts/project-write').ProjectFile>>
  copyLibrarySkill?(request: import('../../contracts/resource-copy').ResourceCopyRequest): Promise<GatewayResult<import('../../contracts/resource-copy').ResourceCopyResult>>
  copyLibraryMcp?(request: import('../../contracts/resource-copy').ResourceCopyRequest): Promise<GatewayResult<import('../../contracts/resource-copy').ResourceCopyResult>>
  scanProjectImports?(request: import('../../contracts/project-auto-import').AutoImportRequest): Promise<GatewayResult<import('../../contracts/project-auto-import').AutoImportScan>>
  importProjectResource?(path: string, agentId: import('../../domain/agent').AgentId, candidate: import('../../contracts/project-auto-import').AutoImportCandidate): Promise<GatewayResult<boolean>>

  readPreferences?(): Promise<GatewayResult<import('../../contracts/preferences').Preferences>>
  savePreferences?(preferences: import('../../contracts/preferences').Preferences): Promise<GatewayResult<import('../../contracts/preferences').Preferences>>
  readAgentLock?(agentId: import('../../domain/agent').AgentId): Promise<GatewayResult<import('../../contracts/project-write').AgentLock | null>>
  prepareInitialAgentLock?(request: import('../../contracts/project-write').AgentConfigurationInput): Promise<GatewayResult<import('../../contracts/project-write').ProjectSnapshot>>
  createInitialAgentLock?(request: import('../../contracts/project-write').InitialAgentLockRequest): Promise<GatewayResult<void>>
  importLibraryOnly?(request: import('../../contracts/library-only').LibraryOnlyRequest): Promise<GatewayResult<void>>
  readSourceSnapshots?(request: SourceReference[]): Promise<GatewayResult<SourceSnapshot[]>>
  createUserBackup(request: NativeBackupRequest): Promise<GatewayResult<NativeBackupResult>>
  restoreBackup(request: NativeRestoreBackupRequest): Promise<GatewayResult<NativeRestoreBackupResult>>
  organizeInstructions(request: NativeInstructionOrganizeRequest): Promise<GatewayResult<NativeInstructionOrganizeResult>>
  prepareInstructions?(request: NativePrepareInstructionOrganizeRequest): Promise<GatewayResult<NativePrepareInstructionOrganizeResult>>
  prepareSkills?(request: NativePrepareSkillOrganizeRequest): Promise<GatewayResult<NativePrepareSkillOrganizeResult>>
  organizeSkills?(request: NativeOrganizeSkillsRequest): Promise<GatewayResult<NativeOrganizeSkillsResult>>
  prepareResources?(request: NativePrepareResourceOrganizeRequest): Promise<GatewayResult<NativePrepareResourceOrganizeResult>>
  organizeResources?(request: NativeResourceOrganizeRequest): Promise<GatewayResult<NativeResourceOrganizeResult>>
  prepareNewInstruction?(request: NativePrepareNewInstructionRequest): Promise<GatewayResult<NativePrepareNewInstructionResult>>
  applyNewInstruction?(request: NativeApplyNewInstructionRequest): Promise<GatewayResult<NativeApplyNewInstructionResult>>
  /**
   * 在用户确认整理后初始化 Ageneat 数据空间。
   * 仅首次写入设置、注册表与预设 Instruction，不覆盖已有用户内容。
   */
  initializeAgeneatData(): Promise<GatewayResult<void>>
  readResourcePreview?(request: import('../../contracts/resource-preview').ResourcePreviewRequest): Promise<GatewayResult<import('../../contracts/resource-preview').ResourcePreviewDocument>>
  inspectMcpImport?(body: string): Promise<GatewayResult<import('../../contracts/library-instruction').McpImportInspection>>
  createLibraryMcp?(request: import('../../contracts/library-instruction').CreateInstructionRequest): Promise<GatewayResult<string>>
  readLibraryMcp?(resourceId: string, path: string): Promise<GatewayResult<import('../../contracts/library-instruction').InstructionDocument>>
  saveLibraryMcpTools?(request: { resourceId: string; path: string; expectedChecksum: string; tools: import('../../contracts/library-instruction').McpToolsCatalog['tools'] }): Promise<GatewayResult<import('../../contracts/library-instruction').InstructionDocument>>
  saveLibraryMcp?(request: import('../../contracts/library-instruction').SaveInstructionRequest): Promise<GatewayResult<import('../../contracts/library-instruction').InstructionDocument>>
  prepareDeleteLibraryInstruction?(resourceId: string, path: string): Promise<GatewayResult<import('../../contracts/library-instruction').InstructionDeletePreview>>
  deleteLibraryInstruction?(request: import('../../contracts/library-instruction').DeleteInstructionRequest): Promise<GatewayResult<void>>
  readLibraryInstruction?(resourceId: string, path: string): Promise<GatewayResult<import('../../contracts/library-instruction').InstructionDocument>>
  createLibraryInstruction?(request: import('../../contracts/library-instruction').CreateInstructionRequest): Promise<GatewayResult<string>>
  saveLibraryInstruction?(request: import('../../contracts/library-instruction').SaveInstructionRequest): Promise<GatewayResult<import('../../contracts/library-instruction').InstructionDocument>>
  saveLibraryNote?(request: import('../../contracts/library').SaveLibraryNoteRequest): Promise<GatewayResult<string>>
  saveLibraryTags?(request: import('../../contracts/library').SaveLibraryTagsRequest): Promise<GatewayResult<string[]>>
  readPluginSource?(resourceId: string, path: string): Promise<GatewayResult<import('../../contracts/plugin-files').PluginSource>>
  inspectConfiguration?(path: string, agentId: import('../../domain/agent').AgentId, scope: import('../../contracts/project-write').ConfigurationScope, includeSkills?: boolean): Promise<GatewayResult<import('../../contracts/project-write').ProjectFile[]>>
  readPluginInventory?(request: import('../../contracts/plugin-children').PluginInventoryRequest): Promise<GatewayResult<import('../../contracts/plugin-children').PluginInventory>>
  readNativePluginTree?(agentId: import('../../domain/agent').AgentId, path: string): Promise<GatewayResult<import('../../contracts/plugin-files').PluginFiles>>
  renameNativeInstruction?(request: import('../../contracts/instruction-overview').NativeInstructionRename): Promise<GatewayResult<string>>
  readNativeMcp?(request: import('../../contracts/native-mcp').NativeMcpTarget): Promise<GatewayResult<import('../../contracts/project-write').ProjectFile>>
  saveNativeMcp?(request: import('../../contracts/native-mcp').NativeMcpWrite): Promise<GatewayResult<import('../../contracts/project-write').ProjectFile>>
  readNativeInstruction?(request: import('../../contracts/instruction-overview').NativeInstructionTarget): Promise<GatewayResult<import('../../contracts/library-instruction').InstructionDocument>>
  saveNativeInstruction?(request: import('../../contracts/instruction-overview').NativeInstructionSave): Promise<GatewayResult<import('../../contracts/library-instruction').InstructionDocument>>
  readInstructionOverview?(request: import('../../contracts/instruction-overview').InstructionOverviewRequest): Promise<GatewayResult<import('../../contracts/instruction-overview').InstructionOverviewFile[]>>
  readLibraryTree?(resourceId: string, path: string): Promise<GatewayResult<import('../../contracts/library').LibraryTree>>
  readResourceUsage?(): Promise<GatewayResult<import('../../contracts/resource-usage').ResourceUsageSnapshot>>
  readLibrary?(): Promise<GatewayResult<import('../../contracts/library').LibraryCatalog>>
  removeLibraryEntry?(resourceId: string): Promise<GatewayResult<void>>
  updatePresetDetails?(request: import('../../contracts/preset').UpdatePresetDetailsRequest): Promise<GatewayResult<import('../../contracts/library').LibraryResource>>
  removeReadonlyPresetReferences?(resourceId: string, expectedChecksum: string): Promise<GatewayResult<import('../../contracts/library').LibraryResource>>
  savePreset?(request: import('../../contracts/preset').SavePresetRequest): Promise<GatewayResult<import('../../contracts/library').LibraryResource>>
  readAutoImportIgnoredResources?(): Promise<GatewayResult<string[]>>
  readResourcePolicy?(): Promise<GatewayResult<unknown>>
  readProjectListFilters?(): Promise<GatewayResult<ProjectListFilterSettings>>
  saveProjectListFilters?(settings: ProjectListFilterSettings): Promise<GatewayResult<ProjectListFilterSettings>>
  setLibraryArchiveConfirmation?(skip: boolean): Promise<GatewayResult<import('../../contracts/ui-state').LibraryUiState>>
  readLibraryUiState?(): Promise<GatewayResult<import('../../contracts/ui-state').LibraryUiState>>
  setLibraryPin?(resourceId: string, pinned: boolean): Promise<GatewayResult<import('../../contracts/ui-state').LibraryUiState>>
  addMissingUserPlugins?(request: import('../../contracts/missing-user-plugins').AddMissingUserPluginsRequest): Promise<GatewayResult<void>>
  readUserPluginPromptDismissed?(agentId: import('../../domain/agent').AgentId): Promise<GatewayResult<boolean>>
  dismissUserPluginPrompt?(agentId: import('../../domain/agent').AgentId): Promise<GatewayResult<void>>
  readUserPluginConfiguration?(agentId: import('../../domain/agent').AgentId): Promise<GatewayResult<import('../user-plugin').UserPluginConfiguration>>
  writeUserPlugin?(request: import('../../contracts/project-plugin').ProjectPluginWrite): Promise<GatewayResult<void>>
  writeProjectPlugin?(request: import('../../contracts/project-plugin').ProjectPluginWrite): Promise<GatewayResult<void>>
  readProjectUiState?(): Promise<GatewayResult<ProjectUiState>>
  saveProjectUiState?(state: ProjectUiState): Promise<GatewayResult<ProjectUiState>>
  readWindowSettings?(): Promise<GatewayResult<WindowSettings>>
  saveWindowSettings?(settings: WindowSettings): Promise<GatewayResult<WindowSettings>>
  launchInitialSession?(request: import('../../contracts/initial-session').InitialSessionRequest): Promise<GatewayResult<void>>
  inspectProjectClear?(request: import('../../contracts/project-write').ProjectClearRequest): Promise<GatewayResult<import('../../contracts/project-write').ProjectClearCheck>>
  clearProject?(request: import('../../contracts/project-write').ProjectClearRequest, mode: import('../../contracts/project-write').ProjectClearMode): Promise<GatewayResult<import('../../contracts/project-write').ProjectClearResult>>
  updateApiKeyName?(recordId: string, name: string): Promise<GatewayResult<string>>
  updateApiKeyNote?(recordId: string, note: string): Promise<GatewayResult<string>>
  readApiKeyValue?(recordId: string): Promise<GatewayResult<string>>
  apiKeyExists?(value: string): Promise<GatewayResult<boolean>>
  listApiKeys?(): Promise<GatewayResult<import('../../contracts/api-key-registry').ApiKeySummary[]>>
  fetchNativeModelCatalog?(agentId: string, serviceId: string): Promise<GatewayResult<import('../../contracts/api-configuration').NativeModelCatalogResult>>
  fetchApiModels?(request: FetchApiModelsRequest): Promise<GatewayResult<ApiModel[]>>
  createManualApiKey?(request: CreateManualApiKeyRequest): Promise<GatewayResult<ApiKeyCreated>>
  getInitializationStatus?(): Promise<GatewayResult<NativeInitializationStatus>>
  setInitializationStatus?(request: NativeSetInitializationStatusRequest): Promise<GatewayResult<NativeInitializationStatus>>
  discardPreparedBackup?(request: NativeDiscardPreparedBackupRequest): Promise<GatewayResult<NativeInitializationStatus>>
  recoverInterruptedInitialization?(): Promise<GatewayResult<NativeInitializationStatus>>
  completeInitialization?(): Promise<GatewayResult<void>>
  autoManageUser?(request: import('../../contracts/project-auto-manage').AutoManageRequest): Promise<GatewayResult<number>>
  autoManageProject?(request: import('../../contracts/project-auto-manage').AutoManageRequest): Promise<GatewayResult<number>>
  readAgentInstallations?(): Promise<GatewayResult<import('../../contracts/agent-discovery').AgentInstallations>>
  saveAgentInstallations?(settings: import('../../contracts/agent-discovery').AgentInstallations): Promise<GatewayResult<void>>
  checkLatestVersion?(source: LatestVersionSource): Promise<GatewayResult<LatestVersionCheck>>
  discoverAgents(request: AgentDiscoveryRequest): Promise<GatewayResult<AgentDiscoveryResult>>
  scanUserResources(request: NativeScanRequest): Promise<GatewayResult<NativeScanResult>>
  scanSharedSkills?(request: NativeScanRequest): Promise<GatewayResult<NativeSharedSkillScanResult>>
  revealLocalFile(reference: LocalFileReference): Promise<GatewayResult<void>>
  openLocalFile(reference: LocalFileReference): Promise<GatewayResult<void>>
}
