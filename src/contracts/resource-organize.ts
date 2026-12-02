import type { OrganizeReport } from './organize-report'
import type { SourceSnapshot, NativeFileWrite } from './source-snapshot'
import type { AgentId } from '../domain/agent'

export type ResourceConflictResolution = 'remove' | 'replace' | 'new'

export interface McpSource { agentId: AgentId; name: string; originalPath: string }
export interface PluginSource { agentId: AgentId; identifier: string; name: string; originalPath: string; settingsPath: string }
export interface ResourcePreparationIntent {
  mcps: McpSource[]
  plugins: PluginSource[]
}

export interface NativeMcpOrganizeCandidate extends McpSource {
  /** 仅保留用户配置，入库规则不变。 / Preserve user settings without changing ingestion rules. */
  userSkip?: boolean
  source: SourceSnapshot
  definition: Record<string, unknown>
  definitionTransport: string
}

export interface NativePluginOrganizeCandidate extends PluginSource {
  /** 仅用于新资源入库；更新保留已有标签。 / Used on creation only; updates preserve existing tags. */
  tags?: string[]
  userSkip?: boolean
  source: SourceSnapshot
  settings: SourceSnapshot
  manifest: Record<string, unknown> | null
  catalog: Record<string, unknown[]>
  libraryResourceId: string
  nativeEnabled: boolean
}

export interface NativePrepareResourceOrganizeRequest {
  mcps: NativeMcpOrganizeCandidate[]
  plugins: NativePluginOrganizeCandidate[]
}

export interface PreparedMcpCandidate extends NativeMcpOrganizeCandidate {
  checksum: string
  libraryStatus: 'new' | 'existing'
  resourceId: string
  transport: 'stdio' | 'streamableHttp' | 'unknown'
}

export interface PreparedPluginCandidate extends NativePluginOrganizeCandidate {
  checksum: string
  /** Plugin 按 Registry 自动登记或更新，不进入冲突选择。 / Register or update plugins against Registry without conflict selection. */
  libraryAction: 'register' | 'upToDate' | 'update'
  libraryStatus: 'new' | 'existing'
  resourceId: string
  userEnabled: boolean
}

export interface NativeResourceConflict {
  candidateKey: string
  existingChecksum: string | null
  existingName: string
  existingPath: string
  existingRevealPath: string
  existingSource: string
  candidateRevealPath: string
  kind: 'mcp' | 'plugin'
  name: string
}

export interface NativePrepareResourceOrganizeResult extends OrganizeReport {
  conflicts: NativeResourceConflict[]
  mcps: PreparedMcpCandidate[]
  plugins: PreparedPluginCandidate[]
}

export interface ResourceConflictDecision {
  candidateKey: string
  newName?: string
  resolution: ResourceConflictResolution
}

export interface NativeResourceOrganizeRequest extends NativePrepareResourceOrganizeRequest {
  nativeWrites: NativeFileWrite[]
  backupId: string
  decisions: ResourceConflictDecision[]
  prepared: NativePrepareResourceOrganizeResult
}

export interface OrganizedMcp {
  action: 'remove' | 'userScopeDisable' | 'userSkip'
  agentId: AgentId
  name: string
  resourceId: string
  userState: 'disabled' | 'unchanged'
}

export interface OrganizedPlugin {
  action: 'update' | 'userScopeDisable' | 'updateAndDisable' | 'userSkip'
  agentId: AgentId
  name: string
  resourceId: string
  userState: 'disabled' | 'unchanged'
}

export interface NativeResourceOrganizeResult extends OrganizeReport {
  mcps: OrganizedMcp[]
  plugins: OrganizedPlugin[]
}
