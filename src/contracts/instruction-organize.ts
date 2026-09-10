import type { AgentId } from '../domain/agent'

export type InstructionSourceType = 'main' | 'rule' | 'included'
export type InstructionConflictResolution = 'skip' | 'replace' | 'new'

export interface InstructionOrganizeSource {
  originalPath: string
  sourceType: InstructionSourceType
}

export interface NativeInstructionOrganizeRequest {
  agentId: AgentId
  backupId: string
  sources: InstructionOrganizeSource[]
  candidates: PreparedInstructionCandidate[]
  decisions: InstructionConflictDecision[]
}

export interface NativePrepareInstructionOrganizeRequest {
  agentId: AgentId
  sources: InstructionOrganizeSource[]
}

export interface PreparedInstructionCandidate extends InstructionOrganizeSource {
  checksum: string
  moduleFileName: string
  resourceId: string
}

export interface NativeInstructionConflict {
  candidate: PreparedInstructionCandidate
  existingChecksum: string | null
}

export interface NativePrepareInstructionOrganizeResult {
  candidates: PreparedInstructionCandidate[]
  conflicts: NativeInstructionConflict[]
}

export interface InstructionConflictDecision {
  originalPath: string
  resolution: InstructionConflictResolution
  /** resolution 为 new 时必填；值为完整的新模块名，不含 .md。 / Required for new; the complete module name without .md. */
  newModuleName?: string
}

export interface OrganizedInstructionModule {
  moduleFileName: string
  originalPath: string
  resourceId: string
  sourceType: InstructionSourceType
}

export interface NativeInstructionOrganizeResult {
  modules: OrganizedInstructionModule[]
}
