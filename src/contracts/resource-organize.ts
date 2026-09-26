import type { OrganizeReport } from './organize-report'
import type { SourceSnapshot, NativeFileWrite } from './source-snapshot'
import type { AgentId } from '../domain/agent'

export type ResourceConflictResolution = 'remove' | 'replace' | 'new'

export interface McpSource { agentId: AgentId; name: string; originalPath: string }
export interface PluginSource { agentId: AgentId; identifier: string; name: string; originalPath: string; settingsPath: string }
export interface ApiKeySource { agentId: AgentId; baseUrlKey?: string; keyName: string; originalPath: string }

export interface ResourcePreparationIntent {
  mcps: McpSource[]
  plugins: PluginSource[]
  apiKeys: ApiKeySource[]
}

export interface NativeMcpOrganizeCandidate extends McpSource {
  /** 仅保留用户配置，入库规则不变。 / Preserve user settings without changing ingestion rules. */
  userSkip?: boolean
  source: SourceSnapshot
  definition: Record<string, unknown>
  definitionTransport: string
}

export interface NativePluginOrganizeCandidate extends PluginSource {
  userSkip?: boolean
  source: SourceSnapshot
  settings: SourceSnapshot
  manifest: Record<string, unknown> | null
  catalog: Record<string, unknown[]>
  libraryResourceId: string
  nativeEnabled: boolean
}

export interface NativeApiKeyOrganizeCandidate extends ApiKeySource {
  source: SourceSnapshot
  value: string
  baseUrl: string | null
}

export interface NativePrepareResourceOrganizeRequest {
  apiKeys: NativeApiKeyOrganizeCandidate[]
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
  /** Registry comparison decides automatic registration/update; Plugin changes never enter Conflict Check. / Registry comparison drives automatic registration/update; Plugin changes never enter Conflict Check. */
  libraryAction: 'register' | 'upToDate' | 'update'
  libraryStatus: 'new' | 'existing'
  resourceId: string
  userEnabled: boolean
}

export interface PreparedApiKeyCandidate extends NativeApiKeyOrganizeCandidate {
  libraryStatus: 'new' | 'existing'
  maskedValue: string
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
  apiKeys: PreparedApiKeyCandidate[]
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

export interface OrganizedApiKey {
  agentId?: AgentId
  originalPath?: string
  baseUrl: string | null
  keyName: string
  maskedValue: string
  recordId: string
}

export interface NativeResourceOrganizeResult extends OrganizeReport {
  apiKeys: OrganizedApiKey[]
  mcps: OrganizedMcp[]
  plugins: OrganizedPlugin[]
}
