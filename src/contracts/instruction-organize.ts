import type { OrganizeReport } from './organize-report'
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
  /** 链接节点不开放用户跳过，仍由原执行规则处理。 / Linked nodes retain existing execution rules and cannot be user-skipped. */
  isSymlink?: boolean
  agentId?: AgentId
  checksum: string
  moduleFileName: string
  resourceId: string
}

export interface NativePrepareInstructionOrganizeResult extends OrganizeReport {
  candidates: PreparedInstructionCandidate[]
}

export interface OrganizedInstructionModule {
  agentId?: AgentId
  sourceAction: 'copy' | 'remove'
  moduleFileName: string
  originalPath: string
  resourceId: string
  sourceType: InstructionSourceType
}

export interface NativeInstructionOrganizeResult extends OrganizeReport {
  modules: OrganizedInstructionModule[]
}
