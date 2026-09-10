export const executableAgentIds = ['claudeCli', 'codexCli', 'piAgent', 'hermesAgent'] as const
/** 共享 Skill 来源使用特殊 agentId 参与备份隔离，但不可被发现或执行。 / Shared Skill sources use a special agentId for backup isolation but are not discoverable or executable. */
export const agentIds = [...executableAgentIds, 'agentsSharedSkills'] as const

export type AgentId = (typeof agentIds)[number]
export type ExecutableAgentId = (typeof executableAgentIds)[number]

export type AgentSupportStatus = 'supported' | 'unsupported'

export interface AgentDefinition {
  id: ExecutableAgentId
  commandNames: readonly string[]
  supportStatus: AgentSupportStatus
}

export const agentDefinitions: readonly AgentDefinition[] = [
  { id: 'claudeCli', commandNames: ['claude'], supportStatus: 'supported' },
  { id: 'codexCli', commandNames: ['codex'], supportStatus: 'unsupported' },
  { id: 'piAgent', commandNames: ['pi'], supportStatus: 'unsupported' },
  { id: 'hermesAgent', commandNames: ['hermes'], supportStatus: 'unsupported' },
]
