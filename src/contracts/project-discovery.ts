import type { AgentId } from '../domain/agent'

export interface ProjectHistoryRequest { agentId: AgentId; root: string }
export interface ProjectListFilterDefinition {
  id: string
  labelKey: string
  defaultEnabled: boolean
  userConfigurable: boolean
}
export interface ProjectListFilterSettings { states: Record<string, boolean> }
export interface ProjectHistorySnapshot {
  // 可选的原生项目登记或会话索引，由 Adapter 解释。 / Optional native project registry or session index, interpreted by the adapter.
  indexContent?: string
  directories: string[]
  files: { directory: string; name: string; content: string; tailContent?: string; truncated: boolean; modifiedAt?: number }[]
  incomplete: boolean
}
export interface DiscoveredProject {
  // 全局发现不完整仅限制安全操作，不代表当前项目读取失败。 / Incomplete discovery restricts safe actions, not current-project read status.
  discoveryIncomplete?: boolean
  sessionsIncomplete?: boolean
  agentId: AgentId
  source: string
  path: string | null
  sessionIds: string[]
  // 最早可识别会话的创建来源，不依赖当前安装状态。 / Origin of the earliest dated session, independent of installed editions.
  createdBy?: 'cli' | 'desktop' | 'unknown'
  createdAt?: number
  updatedAt?: number
  sessionFiles?: { id: string; path: string; title?: string }[]
  filterReasons?: string[]
}
// 原生真实路径判断 Home，仅继承用户级配置。 / Canonical native Home detection means user-scope settings only.
export interface ProjectListItem extends DiscoveredProject { id: string; name: string; sessionCount: number; managed?: boolean; isHomeDirectory?: boolean; pathStatus?: 'available' | 'missing' | 'invalid' | 'unreadable' }
export interface ProjectDiscoveryResult { projects: ProjectListItem[]; incomplete: boolean }
export interface ProjectDiscoveryServices {
  agentIds: AgentId[]
  filters: readonly ProjectListFilterDefinition[]
  load(filterStates?: Readonly<Record<string, boolean>>, refresh?: boolean): Promise<ProjectDiscoveryResult>
}
