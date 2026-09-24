import type { AgentId } from '../domain/agent'

export interface SourceReference {
  agentId: AgentId
  /** 仅允许用于不可变资源目录的只读解析；写入仍沿用严格的无链接边界。 / Allow symlink resolution only for immutable, read-only resource discovery; writes remain strictly link-free. */
  allowReadOnlySymlinks?: boolean
  path: string
}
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
