import type { McpProbeGateway } from './ports/mcp-probe-gateway'
import type { McpHandshakeResult, McpListKind, McpListing, McpProbeConfig, McpProbeError, McpProbeResult } from '../contracts/mcp-probe'

const listKinds: McpListKind[] = ['tools', 'prompts', 'resources', 'resourceTemplates']
const errorCodes = new Set([
  'missingEnvironmentVariable', 'invalidConfig', 'invalidRequest', 'processStartFailed', 'connectionFailed', 'connectionClosed',
  'invalidResponse', 'responseTooLarge', 'protocolMismatch', 'authenticationFailed', 'httpError',
  'methodNotFound', 'rpcError', 'invalidEndpoint', 'unsupportedProtocol', 'timeout', 'sessionExpired',
  'itemLimit', 'pageLimit', 'invalidCursor',
])
function safeError(reason: unknown): McpProbeError {
  // 仅保留已知错误码，禁止将命令、认证头或服务端正文带到界面。 / Expose only known codes, never raw credentials or server errors.
  if (typeof reason === 'object' && reason !== null && 'code' in reason && typeof reason.code === 'string' && errorCodes.has(reason.code)) {
    const httpStatus = 'httpStatus' in reason && typeof reason.httpStatus === 'number' ? reason.httpStatus : null
    return { code: reason.code, httpStatus }
  }
  return { code: 'connectionFailed' }
}

export function createMcpProbe(gateway: McpProbeGateway) {
  async function connect(config: McpProbeConfig, allowAnonymousTools?: boolean): Promise<McpHandshakeResult> {
    const start = performance.now()
    try { return { status: 'success', value: await (allowAnonymousTools ? gateway.open(config, true) : gateway.open(config)) } }
    catch (reason) { return { status: 'failed', error: safeError(reason), elapsedMs: Math.round(performance.now() - start) } }
  }
  async function list(sessionId: string, kinds: McpListKind[] = listKinds): Promise<Partial<Record<McpListKind, McpListing>>> {
    const lists: Partial<Record<McpListKind, McpListing>> = {}
    // 同一会话按序读取，去重后每类清单只请求一次。 / Reuse one session and request each list once.
    for (const kind of new Set(kinds)) {
      const start = performance.now()
      try { lists[kind] = await gateway.list(sessionId, kind) }
      catch (reason) { lists[kind] = { status: 'failed', items: [], elapsedMs: Math.round(performance.now() - start), error: safeError(reason) } }
    }
    return lists
  }
  async function run(config: McpProbeConfig, kinds: McpListKind[] = listKinds, allowAnonymousTools?: boolean): Promise<McpProbeResult> {
    const handshake = await connect(config, allowAnonymousTools)
    const result: McpProbeResult = { handshake, lists: {} }
    if (handshake.status === 'failed') return result
    try { result.lists = await list(handshake.value.sessionId, kinds) }
    finally {
      try { await gateway.close(handshake.value.sessionId) }
      catch { result.cleanupError = { code: 'cleanupFailed' } }
    }
    return result
  }
  return { connect, list, run, close: (sessionId: string) => gateway.close(sessionId) }
}
