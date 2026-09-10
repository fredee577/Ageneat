import type { AgentId } from '../domain/agent'

export type ScanResourceKind = 'instruction' | 'skill' | 'mcp' | 'plugin' | 'apiKey'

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
  name: string
  preloadBytes: number
  preloadTokens: number
}

export interface ScanMcp extends ScanFileLocation {
  description: string | null
  id: string
  kind: 'mcp'
  name: string
  transport: 'stdio' | 'streamableHttp' | 'unknown'
}

export interface ScanPlugin extends ScanFileLocation {
  agentCount: number
  description: string | null
  enabled: boolean | null
  hookFileCount: number
  id: string
  kind: 'plugin'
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
  name: string
}

export type ScanResource = ScanInstruction | ScanSkill | ScanMcp | ScanPlugin | ScanApiKey

export interface ScanReport {
  agentId: AgentId
  /** `false` 表示本机尚未创建 Claude 用户配置根目录。 */
  claudeRootAvailable: boolean
  resources: ScanResource[]
  skippedPaths: string[]
  /** 原始节点为软链接的资源入口路径，由 Adapter 用于生成安全的整理计划。 */
  symlinkPaths?: string[]
}
