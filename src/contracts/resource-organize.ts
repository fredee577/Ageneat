import type { AgentId } from '../domain/agent'

export type ResourceConflictResolution = 'skip' | 'replace' | 'new'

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
  resourceId: string
  transport: 'stdio' | 'streamableHttp' | 'unknown'
}

export interface PreparedPluginCandidate extends NativePluginOrganizeCandidate {
  checksum: string
  resourceId: string
}

export interface PreparedApiKeyCandidate extends NativeApiKeyOrganizeCandidate {
  maskedValue: string
}

export interface NativeResourceConflict {
  candidateKey: string
  existingChecksum: string | null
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
  agentId: AgentId
  name: string
  resourceId: string
  userState: 'disabled'
}

export interface OrganizedPlugin {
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
