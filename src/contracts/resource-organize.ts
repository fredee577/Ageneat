import type { AgentId } from '../domain/agent'

export type ResourceConflictResolution = 'remove' | 'replace' | 'new'

export interface NativeMcpOrganizeCandidate {
  agentId: AgentId
  name: string
  originalPath: string
}

export interface NativePluginOrganizeCandidate {
  agentId: AgentId
  identifier: string
  name: string
  originalPath: string
  settingsPath: string
}

export interface NativeApiKeyOrganizeCandidate {
  agentId: AgentId
  baseUrlKey?: string
  keyName: string
  originalPath: string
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

export interface NativePrepareResourceOrganizeResult {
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
  backupId: string
  decisions: ResourceConflictDecision[]
  prepared: NativePrepareResourceOrganizeResult
}

export interface OrganizedMcp {
  action: 'remove' | 'userScopeDisable'
  agentId: AgentId
  name: string
  resourceId: string
  userState: 'disabled'
}

export interface OrganizedPlugin {
  action: 'update' | 'userScopeDisable' | 'updateAndDisable'
  agentId: AgentId
  name: string
  resourceId: string
  userState: 'disabled'
}

export interface OrganizedApiKey {
  baseUrl: string | null
  keyName: string
  maskedValue: string
  recordId: string
}

export interface NativeResourceOrganizeResult {
  apiKeys: OrganizedApiKey[]
  mcps: OrganizedMcp[]
  plugins: OrganizedPlugin[]
}
