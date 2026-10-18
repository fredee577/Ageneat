import type { AgentId } from '../domain/agent'
import type { ConfigurationScope, SkillWriteMode } from './project-write'

export interface ResourceUsageLock {
  scope: ConfigurationScope
  agentId: AgentId
  path: string
  projectId: string | null
  projectName: string | null
  resourceIds: string[]
  outputs: { path: string; mode: SkillWriteMode | null; target: string | null }[]
}
export interface PluginUsageConfiguration {
  scope: ConfigurationScope; agentId: AgentId; path: string; projectId: string | null; projectName: string | null
  file: import('./project-write').ProjectFile | null; readFailed: boolean
}
export interface ResourceUsageSnapshot { locks: ResourceUsageLock[]; pluginConfigs: PluginUsageConfiguration[]; incomplete: boolean }
export interface ResourceUsageIssue { agentId?: AgentId; scope?: ConfigurationScope; path: string; identifier?: string; reason: 'readFailed' | 'invalidConfiguration' | 'unknownState' | 'resourceMappingFailed' | 'unsupported' }

export interface ResourceUsageLocation {
  scope: ConfigurationScope
  agentId: AgentId
  path: string
  projectId: string | null
  projectName: string | null
  // 仅 Skill 提供写入方式，未知时不猜测。 / Only Skills have modes; unresolved modes are not guessed.
  skillMode?: SkillWriteMode
  target?: string
}
export interface ResourceUsage {
  issues: ResourceUsageIssue[]
  byResourceId: Record<string, ResourceUsageLocation[]>
  incomplete: boolean
}
