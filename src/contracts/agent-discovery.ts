import type { AgentId, ExecutableAgentId } from '../domain/agent'

export type SupportedPlatform = 'macos' | 'windows'
export type Edition = 'cli' | 'desktop'
export interface CliLaunch {
  command: string
  status: 'available' | 'commandNotFound' | 'executionFailed' | 'timeout'
  commandPath: string | null
  checkedAt: string
}
export interface EditionInstallation {
  installed: boolean
  version: string | null
  // 默认 false，用户实际修正后为 true；保留自动检测证据。 / Defaults to false; true after a manual correction, preserving probe evidence.
  manualAdjust: boolean
  // CLI 专属；本体位置与默认命令可用性独立。 / CLI only; executable location and default-command availability are independent.
  executablePath?: string | null
  launch?: CliLaunch
}
export interface SavedAgentInstallation {
  configRoot: string | null
  editions: Partial<Record<Edition, EditionInstallation>>
}
export type AgentInstallations = Partial<Record<ExecutableAgentId, SavedAgentInstallation>>

// Agent 身份与候选位置由 Adapter 声明，Native 仅执行有限检测。 / Adapters declare identity and candidates; Native runs bounded probes.
export interface AgentDiscoveryTarget {
  agentId: AgentId
  launch?: { command: string; args: string[]; versionPattern: string }
  commandNames: string[]
  configDirectory: string
  cliPaths: string[]
  bundledCliPaths: string[]
  desktopNames: string[]
  desktopBundleIds: string[]
  windowsDesktopPaths: string[]
  windowsPackageNames?: string[]
}
export interface AgentDiscoveryRequest { agents: AgentDiscoveryTarget[]; cliOnly?: boolean }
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
