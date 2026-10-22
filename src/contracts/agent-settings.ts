import type { ExecutableAgentId } from '../domain/agent'

export interface AgentSetting {
  id: string
  labelKey: string
  hintKey: string
  hintValues?: Record<string, string>
  control: 'toggle' | 'select'
  value: boolean | string
  disabled?: boolean
  options?: readonly { value: string; label: string }[]
}

export interface AgentSettingChange { path: string[]; value: string | boolean | null }
export interface AgentSettingsWrite { agentId: ExecutableAgentId; expectedHash: string | null; changes: AgentSettingChange[] }
