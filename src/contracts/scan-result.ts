import type { AgentId } from '../domain/agent'
import type { AppError } from './app-error'

export type ScanResourceKind = 'instruction' | 'skill' | 'mcp' | 'plugin' | 'apiKey'
export type ScanLibraryStatus = 'new' | 'existing'

/** 单个资源类别扫描失败不会中断同一 Agent 的其他类别。 / A failed resource kind never interrupts the remaining kinds for the same Agent. */
export interface ScanKindFailure {
  error: AppError
  kind: ScanResourceKind
  phase: 'nativeScan' | 'followUp' | 'interpret'
}

export interface ScanFileLocation {
  resolvedPath: string
  sourcePath: string
}

export interface ScanInstruction extends ScanFileLocation {
  fullLoadBytes: number
  fullLoadTokens: number
  id: string
  importOrigin: 'claudeMdReference' | null
  kind: 'instruction'
  name: string
  type: 'main' | 'rule' | 'included'
}

export interface ScanSkill extends ScanFileLocation {
  description: string | null
  extraFileBytes: number
  extraFileCount: number
  fullLoadBytes: number
  fullLoadTokens: number
  id: string
  kind: 'skill'
  /** 非 Instruction 资源才由 Library 预检回填；Instruction 仅展示负载。 / Only non-Instruction resources receive Library status; Instructions show load only. */
  libraryStatus?: ScanLibraryStatus
  /** 目标已不存在的软链接仍保留在扫描结果中，供界面标记为不可用。 / A dangling link remains in scan results for unavailable-state display. */
  linkStatus?: 'unavailable'
  name: string
  preloadBytes: number
  preloadTokens: number
}

export interface ScanMcp extends ScanFileLocation {
  description: string | null
  id: string
  kind: 'mcp'
  libraryStatus?: ScanLibraryStatus
  name: string
  /** 非用户定义 MCP 保持可见，但不会生成整理候选。 / Non-user MCPs remain visible but never become organization candidates. */
  origin?: 'user' | 'pluginDerived' | 'hostManaged'
  transport: 'stdio' | 'streamableHttp' | 'unknown'
}

export interface ScanPlugin extends ScanFileLocation {
  agentCount: number
  description: string | null
  /** 安装登记存在但 enabledPlugins 未列出时，等同用户级禁用。 / A registered plugin absent from enabledPlugins is user-scope disabled. */
  enabled: boolean
  hookFileCount: number
  id: string
  kind: 'plugin'
  libraryStatus?: ScanLibraryStatus
  marketplace: string
  mcpCount: number
  name: string
  scope: string
  skillCount: number
  version: string | null
}

export interface ScanApiKey extends ScanFileLocation {
  apiKey: string | null
  baseUrl: string | null
  id: string
  kind: 'apiKey'
  libraryStatus?: ScanLibraryStatus
  name: string
}

export type ScanResource = ScanInstruction | ScanSkill | ScanMcp | ScanPlugin | ScanApiKey

export interface ScanReport {
  agentId: AgentId
  /** `false` 表示本机尚未创建 Claude 用户配置根目录。 */
  rootAvailable: boolean
  resources: ScanResource[]
  skippedPaths: string[]
  /** 原始节点为软链接的资源入口路径，由 Adapter 用于生成安全的整理计划。 */
  symlinkPaths?: string[]
}
