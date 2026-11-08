import type { SkillMetrics } from './library'
import type { ProjectFile, ProjectLock, ProjectSnapshot } from './project-write'
export type ProjectResourceStatus = 'existing' | 'modified' | 'notInLibrary' | 'new'
export interface ExistingResourceDraft {
  kind: 'skill' | 'mcp'
  name: string
  path: string
  expectedHash: string
  contentHash?: string
  resourceId: string
  action: 'retain' | 'remove' | 'library'
}
export interface ExistingProjectResource extends ExistingResourceDraft {
  status: Exclude<ProjectResourceStatus, 'new'>
  skillMetrics?: SkillMetrics
  linkedToLibrary?: boolean
  /** 仅供展示和改指，linkedToLibrary 仍表示最终目标关系。 / Presentation and relinking only; linkedToLibrary retains final-target semantics. */
  directlyLinkedToLibrary?: boolean
  target?: string
  symlink: boolean
  managed: boolean
}
export interface ProjectResourceInspection {
  /** 仅自动维护跳过已纳管条目；完整检查不设置。 / Skip owned entries only during automatic maintenance. */
  unmanagedOnly?: boolean
  libraryLinkedSkills?: string[]
  skillMetrics?: Record<string, SkillMetrics>
  files: ProjectFile[]
  resources: ProjectSnapshot['resources']
  lock: ProjectLock | null
}
export const resourceStatusLabels: Record<ProjectResourceStatus, string> = { existing: 'Existing', modified: 'Modified', notInLibrary: 'Not in Library', new: 'New' }
