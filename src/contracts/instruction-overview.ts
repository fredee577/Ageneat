import type { AgentId } from '../domain/agent'
import type { ConfigurationScope } from './project-write'
export interface InstructionOverviewRequest { agentId: AgentId; scope: ConfigurationScope; path: string }
export interface InstructionOverviewFile { path: string; name: string; empty: boolean; estimatedTokens: number }

export interface NativeInstructionTarget extends InstructionOverviewRequest { filePath: string }
export interface NativeInstructionSave extends NativeInstructionTarget { body: string; expectedChecksum: string }

export interface NativeInstructionRename extends NativeInstructionTarget { name: string; expectedChecksum: string }
