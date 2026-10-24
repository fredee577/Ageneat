import type { ProjectResourceInspection, ExistingProjectResource } from './project-existing'
import type { LibraryResource } from './library'
import type { ProjectConflictResolution, ProjectInput, ProjectPlan, ProjectSnapshot } from './project-write'

export interface SharedSkillsOverview { path: string; directoryExists: boolean; inspection: ProjectResourceInspection }
export interface SharedSkillsView extends SharedSkillsOverview { rows: ExistingProjectResource[]; selection: LibraryResource[]; library: LibraryResource[]; modifiedIds: string[] }
export interface SharedSkillRules {
  inspect(inspection: ProjectResourceInspection): ExistingProjectResource[]
  plan(snapshot: ProjectSnapshot, decisions: Readonly<Record<string, ProjectConflictResolution>>): ProjectPlan
  modified(snapshot: ProjectSnapshot): string[]
}
export type SharedSkillsInput = ProjectInput

export interface SharedSkillDiscovery { names: string[]; newNames: string[] }
export interface SharedSkillLinkedRemoval {
  agentId: string; path: string; sharedPath: string; target: string; expectedHash: string;
  lock: import('./project-write').ProjectFile;
}
