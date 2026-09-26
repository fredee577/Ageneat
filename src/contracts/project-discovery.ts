import type { AgentId } from '../domain/agent'

export interface ProjectHistoryRequest { agentId: AgentId; root: string }
export interface ProjectHistorySnapshot {
  // 可选的原生标题索引，由 Adapter 解释。 / Optional native title index, interpreted by the adapter.
  indexContent?: string
  directories: string[]
  files: { directory: string; name: string; content: string; truncated: boolean; modifiedAt?: number }[]
  incomplete: boolean
}
export interface DiscoveredProject {
  agentId: AgentId
  source: string
  path: string | null
  sessionIds: string[]
  updatedAt?: number
  sessionFiles?: { id: string; path: string; title?: string }[]
}
export interface ProjectListItem extends DiscoveredProject { id: string; name: string; sessionCount: number; managed?: boolean }
export interface ProjectDiscoveryResult { projects: ProjectListItem[]; incomplete: boolean }
export interface ProjectDiscoveryServices {
  agentIds: AgentId[]
  load(): Promise<ProjectDiscoveryResult>
}
