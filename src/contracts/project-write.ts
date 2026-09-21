import type { AgentId } from '../domain/agent'
import type { PresetResourceReference } from './preset'

export interface ProjectInput { path: string; agentId: AgentId; resources: PresetResourceReference[] }
export interface ProjectFile { path: string; bytes: number[] | null; hash: string | null; executable: boolean }
export interface ProjectOutput {
  path: string; hash: string; executable: boolean
  // 仅记录 Adapter 管理的原生条目名，不表示通用字段路径。 / Native entry names owned by the Adapter, not generic field paths.
  ownedKeys: string[]
}
export interface ProjectLock {
  schemaVersion: string; projectId: string; agentId: AgentId; updatedAt: string
  resources: PresetResourceReference[]; outputs: ProjectOutput[]
}
export interface ProjectSnapshot {
  input: ProjectInput; projectId: string; files: ProjectFile[]; lock: ProjectLock | null; lockHash: string | null
  resources: { resourceId: string; kind: string; files: ProjectFile[] }[]
  gitExclude: boolean
}
export interface ProjectWrite { path: string; bytes: number[] | null; executable: boolean; ownedKeys: string[] }
export interface ProjectPlan { snapshot: ProjectSnapshot; writes: ProjectWrite[] }
export interface PendingProject { projectId: string; agentId: AgentId; paths: string[] }
export interface ProjectWriteResult { projectId: string; path: string }
