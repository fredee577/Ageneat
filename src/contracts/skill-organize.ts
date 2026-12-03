import type { OrganizeReport } from './organize-report'
import type { AgentId } from '../domain/agent'
import type { NativeFileWrite } from './source-snapshot'

export type SkillSourceMode = 'move' | 'copy'
export type SkillConflictResolution = 'remove' | 'replace' | 'new'
/** source 为扫描到的实体；scannedTarget 属于本批实体；externalTarget 仅由软链接发现。 / Source is scanned directly; scannedTarget belongs to this batch; externalTarget is discovered only by a link. */
export type SkillEntityScope = 'source' | 'scannedTarget' | 'externalTarget'

/** 扫描后、备份前的 Skill 入库候选。路径均相对用户目录。 */
export interface NativeSkillOrganizeCandidate {
  agentId: AgentId
  originalPath: string
  expectedEntryType: 'directory' | 'symlink'
  /** Adapter 决定实体复制或迁移；Native 仅校验并执行。 / The Adapter decides copy or move; Native only validates and executes. */
  sourceMode: SkillSourceMode
  /** 复制目标可保留原节点；已整理的软链接或 move 实体才移除来源。 / Copy may retain the source; links and moved entities remove it. */
  removeSource: boolean
}

export interface NativePrepareSkillOrganizeRequest {
  candidates: NativeSkillOrganizeCandidate[]
}

export interface PreparedSkillCandidate extends NativeSkillOrganizeCandidate {
  checksum: string
  description: string
  entityScope: SkillEntityScope
  importOrigin: 'native' | 'shared'
  libraryStatus: 'new' | 'existing'
  /** 真实实体相对用户目录的路径；软链接恢复与入库均不跟随原链接节点。 / The real entity path relative to user home; imports never follow the original link node. */
  resolvedEntityPath: string
  resourceId: string
  skillName: string
  sourceMode: SkillSourceMode
}

export interface NativeSkillConflict {
  candidate: PreparedSkillCandidate
  existingName: string
  existingPath: string
  existingRevealPath: string
  existingChecksum: string
  existingResourceId: string
  existingSource: string
  candidateRevealPath: string
}

export interface NativePrepareSkillOrganizeResult extends OrganizeReport {
  failures?: { candidate: NativeSkillOrganizeCandidate; error: import('./app-error').AppError }[]
  candidates: PreparedSkillCandidate[]
  conflicts: NativeSkillConflict[]
}

export interface SkillConflictDecision {
  originalPath: string
  resolution: SkillConflictResolution
  /** resolution 为 new 时必填；将写入入库副本的 SKILL.md frontmatter。 */
  newSkillName?: string
}

export interface NativeOrganizeSkillsRequest {
  backupId: string
  candidates: PreparedSkillCandidate[]
  decisions: SkillConflictDecision[]
  /** Skill 入库成功后才执行的 Agent 配置清理。 / Agent configuration cleanup executed only after skill ingestion succeeds. */
  nativeWrites?: NativeFileWrite[]
}

export interface OrganizedSkill {
  agentId: AgentId
  libraryPath: string
  originalPath: string
  resourceId: string
  sourceMode: SkillSourceMode
}

export interface NativeOrganizeSkillsResult extends OrganizeReport {
  /** application 记录已成功提交的配置写入，供后续快照衔接。 / Application records committed settings writes for subsequent snapshots. */
  settingsWrites?: NativeFileWrite[]
  /** 仅记录实际需要延后清理配置的项目。 / Track only items requiring deferred settings cleanup. */
  deferredSettingsItemIds?: string[]
  skills: OrganizedSkill[]
}
