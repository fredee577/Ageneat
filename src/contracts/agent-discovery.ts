import type { AgentId, ExecutableAgentId } from '../domain/agent'

export type SupportedPlatform = 'macos' | 'windows'
export type Edition = 'cli' | 'desktop'
export interface EditionInstallation {
  installed: boolean
  version: string | null
  source: 'auto' | 'manual'
}
export interface SavedAgentInstallation {
  configRoot: string | null
  editions: Partial<Record<Edition, EditionInstallation>>
}
export type AgentInstallations = Partial<Record<ExecutableAgentId, SavedAgentInstallation>>

// Agent 身份与候选位置由 Adapter 声明，Native 仅执行有限检测。 / Adapters declare identity and candidates; Native runs bounded probes.
export interface AgentDiscoveryTarget {
  agentId: AgentId
  commandNames: string[]
  configDirectory: string
  cliPaths: string[]
  bundledCliPaths: string[]
  desktopNames: string[]
  desktopBundleIds: string[]
  windowsDesktopPaths: string[]
}
export interface AgentDiscoveryRequest { agents: AgentDiscoveryTarget[] }
export interface AgentInstallation {
  agentId: AgentId
  configRoot: string | null
  targetRoot: string
  editions: Partial<Record<Edition, EditionInstallation>>
  directoryError?: import('./app-error').AppError
}
export interface AgentDiscoveryResult {
  agents: AgentInstallation[]
  platform: SupportedPlatform
}
