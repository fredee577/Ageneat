import { invoke } from '@tauri-apps/api/core'
import { createMcpProbe } from '../application/mcp-probe'
import type { McpProbeGateway } from '../application/ports/mcp-probe-gateway'

const gateway: McpProbeGateway = {
  open: (config, allowAnonymousTools) => invoke('open_mcp_probe', { config, allowAnonymousTools }),
  list: (sessionId, kind) => invoke('list_mcp_probe', { sessionId, kind }),
  close: sessionId => invoke('close_mcp_probe', { sessionId }),
}

export const mcpProbe = createMcpProbe(gateway)
