import type { AgentId } from '../domain/agent'
export interface NativeScanRequest {
  agentId: AgentId
  /** 仅读取每个绝对路径所指向的单个文件，不递归目录。 */
  exactFilePaths?: string[]
  relativePaths: string[]
}

export interface NativeScannedFile {
  content: string | null
  resolvedPath: string
  sizeBytes: number
  sourcePath: string
}

export interface NativeScanResult {
  /** Agent 用户配置根目录是否存在且可作为目录读取。 */
  rootAvailable: boolean
  files: NativeScannedFile[]
  skippedPaths: string[]
  /** 扫描过程中遇到的原始软链接节点路径；内容读取仍可使用其解析后的目标。 */
  symlinkPaths?: string[]
}
