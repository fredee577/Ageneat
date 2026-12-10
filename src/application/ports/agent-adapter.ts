import type { SourceReference, SourceSnapshot } from '../../contracts/source-snapshot'
import type { AgentId, AgentSupportStatus } from '../../domain/agent'
import type { NativeScanRequest, NativeScanResult } from '../../contracts/native-scan'
import type { ScanReport, ScanResourceKind } from '../../contracts/scan-result'
import type { AgentBackupPlan } from '../../contracts/backup'
import type { NativeInstructionOrganizeRequest, NativePrepareInstructionOrganizeRequest, NativePrepareInstructionOrganizeResult } from '../../contracts/instruction-organize'
import type { NativeOrganizeSkillsRequest, NativePrepareSkillOrganizeRequest, NativePrepareSkillOrganizeResult, SkillConflictDecision, SkillSourceMode } from '../../contracts/skill-organize'
import type { ResourcePreparationIntent, NativePrepareResourceOrganizeRequest, NativeResourceOrganizeRequest, NativePrepareResourceOrganizeResult, ResourceConflictDecision } from '../../contracts/resource-organize'
import type { NewInstructionTarget } from '../../contracts/new-instruction'
import type { LatestVersionSource } from '../../contracts/agent-version'

export interface AgentAdapter {
  readonly pluginChildren?: import('../../contracts/plugin-children').PluginChildrenAdapter
  readonly apiConfiguration?: import('../../contracts/api-configuration').ApiConfigurationAdapter
  createProjectClearWrites?(check: import('../../contracts/project-write').ProjectClearCheck): import('../../contracts/project-write').ProjectClearWrite[]
  readonly userSettingsPath?: string
  readAgentSettings?(file: import('../../contracts/project-write').ProjectFile): import('../../contracts/agent-settings').AgentSetting[]
  changeAgentSetting?(file: import('../../contracts/project-write').ProjectFile, id: string, value: boolean | string): import('../../contracts/agent-settings').AgentSettingChange[]
  editMcp?(text: string, name: string, value: Record<string, unknown>): string
  previewMcp?(text: string, name: string): unknown
  readonly userImportPaths?: { skillRoot: string; mcpPaths: string[] }
  readonly projectImportPaths?: { skillRoot: string; mcpPaths: string[] }
  discoverProjectImports?(scan: import('../../contracts/project-auto-import').AutoImportScan): { candidates: import('../../contracts/project-auto-import').AutoImportCandidate[]; issues: import('../../contracts/project-auto-import').AutoImportIssue[] }
  existingProjectResources?(inspection: import('../../contracts/project-existing').ProjectResourceInspection, scope?: import('../../contracts/project-write').ConfigurationScope): import('../../contracts/project-existing').ExistingProjectResource[]
  // 列表发现与入库共用身份，不需要提前读取完整来源快照。 / Discovery and import share identity without eager full snapshots.
  pluginLibraryResourceId?(name: string, identifier: string): string
  readonly pluginConfigurationPath?: string
  readonly projectPluginConfigurationPath?: string
  missingUserPlugins?(result: import('../../contracts/plugin-validation').PluginValidationResult): import('../../contracts/missing-user-plugins').MissingUserPlugin[]
  addMissingUserPlugins?(file: import('../../contracts/project-write').ProjectFile, identifiers: readonly string[]): import('../../contracts/project-write').ProjectFile
  validatePluginAvailability?(input: import('../../contracts/plugin-validation').PluginValidationInput): import('../../contracts/plugin-validation').PluginValidationResult
  managedProjectPluginIdentifiers?(lock: import('../../contracts/project-write').ProjectLock | null): string[]
  projectPlugins?(files: import('../../contracts/project-write').ProjectFile[], context?: import('../../contracts/project-plugin').PluginPathContext): import('../../contracts/project-plugin').ProjectPlugin[]
  toggleProjectPlugin?(file: import('../../contracts/project-write').ProjectFile, identifier: string, enabled: boolean, context?: import('../../contracts/project-plugin').PluginPathContext): import('../../contracts/project-write').ProjectFile
  parseDiscoveryVersion?(edition: import('../../contracts/agent-discovery').Edition, output: string): string | null
  readonly discovery?: import('../../contracts/agent-discovery').AgentDiscoveryTarget
  readonly latestVersionSource?: LatestVersionSource
  parseSession?(reference: import('../../contracts/project-session').SessionReference, snapshot: import('../../contracts/project-session').SessionSnapshot): import('../../contracts/project-session').SessionSummary
  readonly sessionDeleteSupported?: boolean
  sessionActions?(session: import('../../contracts/project-session').SessionSummary, sessions: readonly import('../../contracts/project-session').SessionSummary[], incomplete: boolean): import('../../contracts/project-session').SessionActions
  sessionResumeCommand?(session: import('../../contracts/project-session').SessionSummary): import('../../contracts/project-session').TerminalCommand
  readonly projectHistoryRequest?: import('../../contracts/project-discovery').ProjectHistoryRequest
  readonly projectListFilters?: readonly import('../../contracts/project-discovery').ProjectListFilterDefinition[]
  interpretProjectHistory?(snapshot: import('../../contracts/project-discovery').ProjectHistorySnapshot): { projects: import('../../contracts/project-discovery').DiscoveredProject[]; incomplete: boolean }
  readonly projectInstructionPath?: string
  readonly userInstructionPath?: string
  readonly instructionTypes?: readonly import('../../contracts/instruction-type').InstructionType[]
  // 资源到原生输出的映射，共享文件关联多个资源。 / Map resources to native outputs, including shared files.
  configurationModifiedResources?(snapshot: import('../../contracts/project-write').ProjectSnapshot, scope: import('../../contracts/project-write').ConfigurationScope): string[]
  configurationResourcePaths?(snapshot: import('../../contracts/project-write').ProjectSnapshot, scope: import('../../contracts/project-write').ConfigurationScope, resourceId: string): string[]
  createProjectPlan?(snapshot: import('../../contracts/project-write').ProjectSnapshot, decisions?: Readonly<Record<string, import('../../contracts/project-write').ProjectConflictResolution>>, scope?: import('../../contracts/project-write').ConfigurationScope, protectedKinds?: readonly string[]): import('../../contracts/project-write').ProjectPlan
  supportsLibraryResource?(resource: import('../../contracts/library').LibraryResource): boolean
  resourceSourceReferences(request: ResourcePreparationIntent): SourceReference[]
  resolveResourceSources(request: ResourcePreparationIntent, snapshots: readonly SourceSnapshot[]): NativePrepareResourceOrganizeRequest
  readonly agentId: AgentId
  readonly supportStatus: AgentSupportStatus
  /** 合并延后的 Skill 清理与资源变更，统一校验写入。 / Merge deferred Skill cleanup and resource changes into one validated write. */
  readonly mergeSkillSettingsIntoResourceWrite?: boolean
  createUserScanRequest(kind: ScanResourceKind): NativeScanRequest
  createUserBackupPlan(report: ScanReport, selectedKinds: readonly ScanResourceKind[], skillOriginalPaths?: readonly string[], instructionOriginalPaths?: readonly string[]): AgentBackupPlan
  createInstructionOrganizeRequest(report: ScanReport, backupId: string, prepared: NativePrepareInstructionOrganizeResult): NativeInstructionOrganizeRequest
  createInstructionOrganizePreparationRequest(report: ScanReport): NativePrepareInstructionOrganizeRequest
  createSkillOrganizeCandidates(report: ScanReport, sourceMode: SkillSourceMode): NativePrepareSkillOrganizeRequest
  skillOrganizeSourceReferences?(report: ScanReport, prepared: NativePrepareSkillOrganizeResult): SourceReference[]
  createSkillOrganizeNativeWrites?(report: ScanReport, prepared: NativePrepareSkillOrganizeResult, snapshots: readonly SourceSnapshot[]): import('../../contracts/source-snapshot').NativeFileWrite[]
  createSkillOrganizeRequest(prepared: NativePrepareSkillOrganizeResult, backupId: string, decisions: readonly SkillConflictDecision[], nativeWrites?: readonly import('../../contracts/source-snapshot').NativeFileWrite[]): NativeOrganizeSkillsRequest
  createResourceOrganizePreparationRequest(report: ScanReport, selectedKinds: readonly ScanResourceKind[], purpose?: 'organize' | 'libraryOnly'): ResourcePreparationIntent
  createResourceOrganizeRequest(report: ScanReport, selectedKinds: readonly ScanResourceKind[], backupId: string, prepared: NativePrepareResourceOrganizeResult, decisions: readonly ResourceConflictDecision[], deferredSkills?: NativePrepareSkillOrganizeResult): NativeResourceOrganizeRequest
  createNewInstructionTargets(): NewInstructionTarget[]
  createFollowUpUserScanRequest?(kind: ScanResourceKind, result: NativeScanResult, purpose?: 'discovery'): NativeScanRequest | null
  interpretUserScan(kind: ScanResourceKind, result: NativeScanResult): ScanReport
}
