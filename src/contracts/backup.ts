import type { AgentId } from '../domain/agent'

export type BackupModule = 'instruction' | 'skill' | 'plugin' | 'mcp' | 'agentSettings'

/** modify 改写节点内容；move 迁移节点；clear 清空目录子节点；remove 删除整个目标节点。 / Modify content; move a node; clear directory children; remove the whole target node. */
export type BackupPlannedOperation = 'modify' | 'move' | 'clear' | 'remove'

export type BackupEntryType = 'file' | 'directory' | 'symlink'

export interface BackupPlanEntry {
  expectedEntryType?: BackupEntryType
  modules: BackupModule[]
  originalPath: string
  plannedOperation: BackupPlannedOperation
}

export interface AgentBackupPlan {
  agentId: AgentId
  entries: BackupPlanEntry[]
}

export interface NativeBackupRequest {
  plans: AgentBackupPlan[]
}

export interface BackupManifestEntry extends BackupPlanEntry {
  agentId: AgentId
  checksum: string
  entryType: BackupEntryType
  linkTarget?: string
  linkTargetScope?: 'claudeInternal' | 'external'
  backupPath: string
}

export interface AgentBackupResult {
  agentId: AgentId
  backupPath: string
  entryCount: number
}

export interface NativeBackupResult {
  agentBackups: AgentBackupResult[]
  agentIds: AgentId[]
  backupId: string
  backupPath: string
  entries: BackupManifestEntry[]
}

export interface NativeRestoreBackupRequest {
  agentId?: AgentId
  backupId: string
}

export interface NativeRestoreBackupResult {
  backupId: string
  restoredEntryCount: number
}
