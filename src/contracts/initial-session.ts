import type { AgentId } from '../domain/agent'

export interface InitialSessionRequest {
  agentId: AgentId
  path: string
}

export type InitialSessionOutcome = 'existing' | 'ready' | 'launchFailed' | 'timeout'
