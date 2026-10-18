import type { AgentId } from '../domain/agent'
import type { ProjectFile } from './project-write'

export interface MissingUserPlugin { identifier: string; name: string }
export interface AddMissingUserPluginsRequest {
  agentId: AgentId
  identifiers: string[]
  expectedHash: string | null
  file: ProjectFile
}
