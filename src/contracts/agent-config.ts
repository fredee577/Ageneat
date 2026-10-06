import type { ExecutableAgentId } from '../domain/agent'

// 业务 ID 与 DOM/CSS 无关；新增控件时在此登记。 / Business IDs are independent of DOM/CSS; register new controls here.
export const agentUiControls = {
  projects: ['sessionDelete', 'sessionResume', 'modelInfo'],
  newProject: ['apply'],
  library: [],
} as const

export type AgentUiPage = keyof typeof agentUiControls
export type AgentUiControl<P extends AgentUiPage> = (typeof agentUiControls)[P][number]
export type AgentEdition = 'cli' | 'desktop'
export type AgentAvailability = 'disabled' | 'hidden'
export type AgentUiCondition = 'desktopInstalled'
export const agentResourceKinds = ['instruction', 'skill', 'plugin', 'mcp', 'apiKey'] as const
export type AgentResourceKind = (typeof agentResourceKinds)[number]

export interface AgentAccessRule {
  readonly availability: AgentAvailability
  readonly reason?: string
}
export interface AgentUiRule extends AgentAccessRule {
  readonly when?: AgentUiCondition
}
export interface AgentConfigEntry {
  readonly info: {
    readonly name: string
    readonly logo: string
    readonly editions: readonly AgentEdition[]
  }
  readonly resourcePicker?: Partial<Readonly<Record<AgentResourceKind, { readonly load: boolean; readonly reason?: string }>>>
  readonly ui?: { readonly [P in AgentUiPage]?: Partial<Readonly<Record<AgentUiControl<P>, AgentUiRule>>> }
}
export interface AgentConfig {
  readonly schemaVersion: 1
  readonly agents: Partial<Readonly<Record<ExecutableAgentId, AgentConfigEntry>>>
}

// 调用方传入当前 Agent 状态；缺省/null 表示尚未确定，不触发已安装条件。 / Caller supplies this Agent's status; omitted/null does not satisfy an installed condition.
export interface AgentInstallationState {
  readonly cli?: boolean | null
  readonly desktop?: boolean | null
}
export interface AgentUiState {
  readonly visible: boolean
  readonly disabled: boolean
  readonly reason?: string
}
export interface AgentUiReader<P extends AgentUiPage> {
  get(controlId: AgentUiControl<P>): AgentUiState
}
