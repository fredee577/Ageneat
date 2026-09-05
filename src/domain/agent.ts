export const agentIds = ['claudeCli', 'codexCli', 'piAgent', 'hermesAgent'] as const

export type AgentId = (typeof agentIds)[number]

export type AgentSupportStatus = 'supported' | 'unsupported'

export interface AgentDefinition {
  id: AgentId
  commandNames: readonly string[]
  supportStatus: AgentSupportStatus
}

export const agentDefinitions: readonly AgentDefinition[] = [
  { id: 'claudeCli', commandNames: ['claude'], supportStatus: 'supported' },
  { id: 'codexCli', commandNames: ['codex'], supportStatus: 'unsupported' },
  { id: 'piAgent', commandNames: ['pi'], supportStatus: 'unsupported' },
  { id: 'hermesAgent', commandNames: ['hermes'], supportStatus: 'unsupported' },
]
