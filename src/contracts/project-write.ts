import type { AgentId } from '../domain/agent'
import type { PresetResourceReference } from './preset'

export type ProjectGitIgnoreMode = 'gitignore' | 'gitInfoExclude'
export interface ProjectInput { path: string; agentId: AgentId; resources: PresetResourceReference[]; gitIgnoreMode?: ProjectGitIgnoreMode | null }
export interface ProjectFile {
  path: string; bytes: number[] | null; hash: string | null; executable: boolean
  // Skill 目录以整体哈希参与校验，不包含可预览的文件字节。 / Skill directories are verified by one hash and have no previewable bytes.
  directory?: boolean
}
export interface ProjectOutput {
  path: string; hash: string; executable: boolean
  // 仅记录 Adapter 管理的原生条目名，不表示通用字段路径。 / Native entry names owned by the Adapter, not generic field paths.
  ownedKeys: string[]
}
export interface ProjectLock {
  schemaVersion: string; projectId: string; agentId: AgentId; updatedAt: string
  resources: PresetResourceReference[]; outputs: ProjectOutput[]
  gitIgnoreMode?: ProjectGitIgnoreMode | null
  gitIgnoreEntries?: string[]
}
export interface ProjectSnapshot {
  input: ProjectInput; projectId: string; files: ProjectFile[]; lock: ProjectLock | null; lockHash: string | null
  resources: { resourceId: string; kind: string; files: ProjectFile[] }[]
}
export interface ProjectWrite { path: string; bytes: number[] | null; executable: boolean; ownedKeys: string[] }
export interface ProjectSkillWrite {
  resourceId: string | null
  path: string
  replace: boolean
}
export type ProjectConflictKind = 'instruction' | 'skill' | 'mcp' | 'plugin'
export type ProjectConflictResolution = 'keep' | 'replace' | 'append'
export interface ProjectConflict {
  id: string
  kind: ProjectConflictKind
  path: string
  resourceId?: string
  resolutions: ProjectConflictResolution[]
}
export interface ProjectPlan {
  snapshot: ProjectSnapshot
  writes: ProjectWrite[]
  skills: ProjectSkillWrite[]
  resources: PresetResourceReference[]
  // Adapter 在计划阶段声明需人工处理的同名内容冲突。 / Adapters declare same-target conflicts requiring a user decision during planning.
  conflicts?: ProjectConflict[]
  // 保留输出的旧基线，执行器独立验证。 / Preserve output baselines with independent executor validation.
  retainedPaths?: string[]
}
export interface PendingProject { projectId: string; agentId: AgentId; paths: string[] }
export interface ProjectWriteResult { projectId: string; path: string; skippedSkills: string[] }
export interface ProjectClearRequest { path: string; agentId: AgentId }
export interface ProjectClearCheck { modifiedPaths: string[] }
export type ProjectClearMode = 'keepModified' | 'deleteAll'
export interface ProjectClearResult { failedPaths: string[] }

// Scope 仅区分写入目标，不计算继承。 / Scope selects write targets without resolving inheritance.
export type ConfigurationScope = 'project' | 'user'
// 用户输出路径相对 Home，持久化时不含项目专属字段。 / User output paths are Home-relative, with no project-only fields persisted.
export type AgentLock = Omit<ProjectLock, 'projectId' | 'gitIgnoreMode' | 'gitIgnoreEntries'>
export interface AgentConfigurationInput { agentId: AgentId; resources: PresetResourceReference[] }

export interface InitialAgentLockRequest { agentId: AgentId; plans: ProjectPlan[] }
