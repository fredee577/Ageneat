import type { AgentId } from '../domain/agent'
import type { ConfigurationScope, SkillWriteMode } from './project-write'

export interface ResourceUsageLock {
  scope: ConfigurationScope | 'shared'
  agentId: AgentId
  path: string
  projectId: string | null
  projectName: string | null
  resourceIds: string[]
  outputs: { resourceId?: string; path: string; mode: SkillWriteMode | null; target: string | null }[]
}
export interface PluginUsageConfiguration {
  scope: ConfigurationScope; agentId: AgentId; path: string; projectId: string | null; projectName: string | null
  file: import('./project-write').ProjectFile | null; readFailed: boolean
}
export interface ResourceUsageSnapshot { locks: ResourceUsageLock[]; pluginConfigs: PluginUsageConfiguration[]; incomplete: boolean }
export interface ResourceUsageIssue { agentId?: AgentId; scope?: ConfigurationScope; path: string; identifier?: string; reason: 'readFailed' | 'invalidConfiguration' | 'resourceMappingFailed' | 'unsupported' }

export interface ResourceUsageLocation {
  scope: ConfigurationScope | 'shared'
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
  // Skill/MCP 为纳管位置，Plugin 为显式配置位置；Instruction 不支持统计，缺项不可视为零。 / Skill/MCP count managed locations; Plugins count explicit configuration; unsupported Instructions must not be shown as zero.
  byResourceId: Record<string, ResourceUsageLocation[]>
  incomplete: boolean
}
