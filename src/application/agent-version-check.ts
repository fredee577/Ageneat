import type { LatestVersionCheck, LatestVersionSource } from '../contracts/agent-version'
import type { ExecutableAgentId } from '../domain/agent'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { GatewayResult } from './ports/native-gateway'

export type LatestVersionReader = (source: LatestVersionSource) => Promise<GatewayResult<LatestVersionCheck>>

export function createLatestVersionChecker(adapters: AdapterRegistry, read: LatestVersionReader) {
  return async (agentId: ExecutableAgentId): Promise<LatestVersionCheck> => {
    const source = adapters.get(agentId)?.latestVersionSource
    return source ? checkLatestVersion(source, read) : { status: 'unsupported' }
  }
}

export async function checkLatestVersion(source: LatestVersionSource, read: LatestVersionReader): Promise<LatestVersionCheck> {
  try {
    const result = await read(source)
    return result.ok ? result.value : { status: 'failed' }
  } catch {
    return { status: 'failed' }
  }
}
