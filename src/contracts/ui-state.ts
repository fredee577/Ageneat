import type { AgentId } from '../domain/agent'

export interface ProjectUiState {
  agentFilter: 'all' | AgentId
  selectedProjectId: string | null
  hiddenProjectIds: string[]
  // 每个项目仅选一档；样式由全局偏好决定。 / One level per project; global preferences define its style.
  projectHighlights: Record<string, 'highlight1' | 'highlight2'>
}

export const defaultProjectUiState: ProjectUiState = {
  agentFilter: 'all',
  selectedProjectId: null,
  hiddenProjectIds: [],
  projectHighlights: {},
}

export interface LibraryUiState { pinnedResourceIds: string[]; skipArchiveConfirmation?: boolean }
