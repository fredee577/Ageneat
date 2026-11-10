import type { McpProbeConfig, McpHandshake, McpListKind, McpListing } from '../../contracts/mcp-probe'

export interface McpProbeGateway {
  open(config: McpProbeConfig): Promise<McpHandshake>
  list(sessionId: string, kind: McpListKind): Promise<McpListing>
  close(sessionId: string): Promise<void>
}
