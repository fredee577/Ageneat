import type { AgentId } from '../domain/agent'

export interface ProjectUiState {
  agentFilter: 'all' | AgentId
  selectedProjectId: string | null
}

export const defaultProjectUiState: ProjectUiState = {
  agentFilter: 'all',
  selectedProjectId: null,
}

export interface LibraryUiState { pinnedResourceIds: string[] }
