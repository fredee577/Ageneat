import type { AgentId } from '../../domain/agent'
import type { AgentAdapter } from './agent-adapter'
import type { ResourceSourceAdapter } from './resource-source-adapter'

export interface AdapterRegistry {
  get(agentId: AgentId): AgentAdapter | undefined
  has(agentId: AgentId): boolean
}

export interface ResourceSourceRegistry {
  get(sourceId: ResourceSourceAdapter['sourceId']): ResourceSourceAdapter | undefined
}
