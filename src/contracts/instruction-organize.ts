import type { AgentId } from '../domain/agent'

export type InstructionSourceType = 'main' | 'rule' | 'included'

export interface InstructionSourceIntent {
  originalPath: string
  sourceType: InstructionSourceType
}

export interface InstructionOrganizeSource extends InstructionSourceIntent {
  moduleFileName: string
  removeSource: boolean
  description: string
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

export interface PreparedInstructionCandidate extends InstructionSourceIntent {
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
