import type { AgentId } from '../domain/agent'

export type InstructionSourceType = 'main' | 'rule' | 'included'

export interface InstructionOrganizeSource {
  originalPath: string
  sourceType: InstructionSourceType
}

export interface NativeInstructionOrganizeRequest {
  agentId: AgentId
  backupId: string
  sources: InstructionOrganizeSource[]
  candidates: PreparedInstructionCandidate[]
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

export interface NativePrepareInstructionOrganizeResult {
  candidates: PreparedInstructionCandidate[]
}

export interface OrganizedInstructionModule {
  sourceAction: 'copy' | 'remove'
  moduleFileName: string
  originalPath: string
  resourceId: string
  sourceType: InstructionSourceType
}

export interface NativeInstructionOrganizeResult {
  modules: OrganizedInstructionModule[]
}
