import type { AgentId } from '../domain/agent'

export type NewInstructionFileState = 'missing' | 'empty' | 'present'

export interface NewInstructionTarget {
  agentId: AgentId
  fileName: string
  originalPath: string
}

export interface NativePrepareNewInstructionRequest {
  targets: NewInstructionTarget[]
}

export interface PreparedNewInstructionTarget extends NewInstructionTarget {
  currentBytes: number
  currentChecksum: string | null
  currentEstimatedTokens: number
  state: NewInstructionFileState
}

export interface NativePrepareNewInstructionResult {
  targets: PreparedNewInstructionTarget[]
}

export interface NativeApplyNewInstructionTarget extends NewInstructionTarget {
  expectedChecksum: string | null
}

export interface NativeApplyNewInstructionRequest {
  content: string
  targets: NativeApplyNewInstructionTarget[]
}

export interface NativeApplyNewInstructionResult {
  writtenPaths: string[]
}
