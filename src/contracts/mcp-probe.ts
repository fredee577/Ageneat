export interface McpProbeConfig {
  type?: 'stdio' | 'http' | 'streamableHttp' | 'sse'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
}

export type McpListKind = 'tools' | 'prompts' | 'resources' | 'resourceTemplates'
export interface McpProbeError { code: string; httpStatus?: number | null }
export interface McpHandshake {
  sessionId: string
  transport: 'stdio' | 'streamableHttp' | 'sse'
  serverInfo: { name: string; version: string; [key: string]: unknown }
  protocolVersion: string
  capabilities: Record<string, unknown>
  elapsedMs: number
}
export interface McpListing {
  status: 'success' | 'unsupported' | 'failed' | 'incomplete'
  items: Record<string, unknown>[]
  elapsedMs: number
  error: McpProbeError | null
}
export type McpHandshakeResult =
  | { status: 'success'; value: McpHandshake }
  | { status: 'failed'; error: McpProbeError; elapsedMs: number }
export interface McpProbeResult {
  cleanupError?: McpProbeError
  handshake: McpHandshakeResult
  lists: Partial<Record<McpListKind, McpListing>>
}
