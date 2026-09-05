import type { AgentId } from '../domain/agent'

export type SupportedPlatform = 'macos' | 'windows'

export interface AgentDiscoveryTarget {
  agentId: AgentId
  commandNames: string[]
}

export interface AgentDiscoveryRequest {
  agents: AgentDiscoveryTarget[]
}

export interface AgentInstallation {
  agentId: AgentId
  executablePath: string | null
  installed: boolean
}

export interface AgentDiscoveryResult {
  agents: AgentInstallation[]
  platform: SupportedPlatform
}
