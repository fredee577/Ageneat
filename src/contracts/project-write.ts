import type { AgentId } from '../domain/agent'
import type { PresetResourceReference } from './preset'

export type SkillWriteMode = 'copy' | 'symlink'
export type ProjectGitIgnoreMode = 'gitignore' | 'gitInfoExclude'
// 草稿固定读取时的文件基准，删除父项与清空子项分别表达。 / Pin the read baseline and distinguish deleting the parent from emptying its children.
export type InstructionBlock = { kind: 'existing'; path: string; expectedHash: string } | { kind: 'resource'; resourceId: string }
export interface InstructionFileDraft { path: string; expectedHash: string | null; removed: boolean; blocks: InstructionBlock[] }
export interface InstructionDraft { path: string; expectedHash: string | null; keepExisting: boolean; removed: boolean }
export interface PluginStateDraft { path: string; expectedHash: string; changes: { identifier: string; enabled: boolean }[] }
// 仅用于本次移除原生条目，不建立 Lock 归属。 / Remove native entries without creating lock ownership.
// 保留条目登记 Lock，移除条目删除原生配置。 / Retained entries join Lock; removed entries leave native configuration.
export interface PluginRemovalDraft { path: string; expectedHash: string; identifiers: string[]; retainedIdentifiers?: string[] }
export interface ProjectInput { existingResources?: import('./project-existing').ExistingResourceDraft[]; pluginRemoval?: PluginRemovalDraft; pluginState?: PluginStateDraft; instruction?: InstructionDraft; instructionFiles?: InstructionFileDraft[]; removedResources?: string[]; path: string; agentId: AgentId; resources: PresetResourceReference[]; gitIgnoreMode?: ProjectGitIgnoreMode | null; skillModes?: Record<string, SkillWriteMode> }
// 资源快照仅跟踪内容，不采集或比较执行权限。 / Resource snapshots track content, not execution permissions.
export interface ProjectFile {
  path: string; bytes: number[] | null; hash: string | null
  // Skill 目录以整体哈希参与校验，不包含可预览的文件字节。 / Skill directories are verified by one hash and have no previewable bytes.
  // Skill 目标内容与链接本身分别校验。 / Verify Skill content separately from the link itself.
  directTarget?: string
  contentHash?: string
  target?: string
  directory?: boolean
}
// 条目基准固定于应用时，不随 Library 更新。 / Entry baselines are pinned at apply time.
export interface ConfigurationEntryBaseline { resourceId: string; keyPath: string[]; value: unknown }
export interface ProjectOutput {
  // Plugin 标识仅用于移除归属，不记录启用状态。 / Plugin identifiers track removal ownership, never enabled state.
  pluginKeys?: string[]
  // 链接跟踪目标，不固定 Library 内容。 / Links track their target, not Library content.
  mode?: SkillWriteMode
  target?: string
  // MCP 与 Plugin 不保存共享文件哈希；MCP 使用条目基线。 / MCP and plugins omit shared-file hashes; MCP uses entry baselines.
  path: string; hash?: string
  // 仅记录 Adapter 管理的原生条目名，不表示通用字段路径。 / Native entry names owned by the Adapter, not generic field paths.
  ownedKeys: string[]
  entries?: ConfigurationEntryBaseline[]
  // 保留差异时的预期哈希，不能替代真实文件校验。 / Expected hash for retained differences; never replaces actual file validation.
  expectedHash?: string
}
export interface ProjectLock {
  apiConfiguration?: import('./api-configuration').ApiConfigurationBinding
  schemaVersion: string; projectId: string; agentId: AgentId; updatedAt: string
  resources: PresetResourceReference[]; outputs: ProjectOutput[]
  gitIgnoreMode?: ProjectGitIgnoreMode | null
  gitIgnoreEntries?: string[]
}
export interface ProjectSnapshot {
  input: ProjectInput; projectId: string; files: ProjectFile[]; lock: ProjectLock | null; lockHash: string | null
  resources: { resourceId: string; kind: string; files: ProjectFile[] }[]
}
// 仅影响持久化基线，写入前仍校验快照。 / Controls persistent baselines only; writes still validate snapshots.
export interface ProjectWrite { pluginKeys?: string[]; trackHash?: boolean; path: string; bytes: number[] | null; ownedKeys: string[]; entries?: ConfigurationEntryBaseline[] }
export interface ProjectSkillWrite {
  resourceId: string | null
  path: string
  replace: boolean
  mode?: SkillWriteMode
  // 仅登记已有目录，默认仍执行原有复制流程。 / Register only; default remains the existing copy flow.
  keepExisting?: boolean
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
export interface ProjectClearCheck { modifiedPaths: string[]; lockHash: string; outputs: ProjectOutput[]; files: ProjectFile[] }
export interface ProjectClearWrite { path: string; expectedHash: string; bytes: number[] }
export interface ProjectClearPlan { lockHash: string; writes: ProjectClearWrite[] }
export type ProjectClearMode = 'recordsOnly' | 'deleteAll'
export interface ProjectClearResult { failedPaths: string[] }

// Scope 仅区分写入目标，不计算继承。 / Scope selects write targets without resolving inheritance.
export type ConfigurationScope = 'project' | 'user'
// 用户输出路径相对 Home，持久化时不含项目专属字段。 / User output paths are Home-relative, with no project-only fields persisted.
export type AgentLock = Omit<ProjectLock, 'projectId' | 'gitIgnoreMode' | 'gitIgnoreEntries'>
export interface AgentConfigurationInput { existingResources?: import('./project-existing').ExistingResourceDraft[]; pluginState?: PluginStateDraft; instruction?: InstructionDraft; instructionFiles?: InstructionFileDraft[]; removedResources?: string[]; agentId: AgentId; resources: PresetResourceReference[]; skillModes?: Record<string, SkillWriteMode> }

export interface InitialAgentLockRequest { agentId: AgentId; plans: ProjectPlan[] }
