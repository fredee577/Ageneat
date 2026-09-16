import type { AgentId } from '../domain/agent'

export interface SourceReference { agentId: AgentId; path: string }
export interface SourceSnapshot extends SourceReference {
  textFiles: Record<string, string>
  checksum: string
  content: string | null
  files: { path: string; sizeBytes: number }[]
}

/** 确认后的文件内容与前置哈希；Rust 独立校验范围与备份。 / Confirmed content and precondition hash; Rust independently checks scope and backup. */
export interface NativeFileWrite {
  agentId: AgentId
  originalPath: string
  expectedChecksum: string
  content: string
}
