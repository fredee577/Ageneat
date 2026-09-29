import type { AgentId } from '../domain/agent'

export interface InitialSessionRequest {
  agentId: AgentId
  path: string
}

export type InitialSessionOutcome = 'ready' | 'launchFailed' | 'timeout'
