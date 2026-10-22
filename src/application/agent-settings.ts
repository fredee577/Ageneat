import type { AgentSetting, AgentSettingsWrite } from '../contracts/agent-settings'
import type { ProjectFile } from '../contracts/project-write'
import type { ExecutableAgentId } from '../domain/agent'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { GatewayResult } from './ports/native-gateway'

export interface AgentSettingsServices {
  load(): Promise<GatewayResult<AgentSetting[]>>
  save(id: string, value: boolean | string): Promise<GatewayResult<AgentSetting[]>>
}
export interface AgentSettingsGateway {
  readAgentSettings?(agentId: ExecutableAgentId): Promise<GatewayResult<ProjectFile>>
  writeAgentSettings?(request: AgentSettingsWrite): Promise<GatewayResult<ProjectFile>>
}
export function createAgentSettingsServices(agentId: ExecutableAgentId, adapters: AdapterRegistry, gateway: AgentSettingsGateway): AgentSettingsServices | undefined {
  const adapter = adapters.get(agentId)
  if (!adapter?.userSettingsPath || !adapter.readAgentSettings || !adapter.changeAgentSetting || !gateway.readAgentSettings || !gateway.writeAgentSettings) return undefined
  const failure = (): GatewayResult<never> => ({ ok: false, error: { code: 'preconditionFailed', params: { path: adapter.userSettingsPath! } } })
  const read = async (): Promise<GatewayResult<ProjectFile>> => {
    const result = await gateway.readAgentSettings!(agentId)
    if (!result.ok) return result
    return result.value.path === adapter.userSettingsPath ? result : failure()
  }
  return {
    async load() {
      try { const result = await read(); return result.ok ? { ok: true, value: adapter.readAgentSettings!(result.value) } : result }
      catch { return failure() }
    },
    async save(id, value) {
      try {
        const current = await read()
        if (!current.ok) return current
        const changes = adapter.changeAgentSetting!(current.value, id, value)
        const result = await gateway.writeAgentSettings!({ agentId, expectedHash: current.value.hash ?? null, changes })
        return result.ok ? { ok: true, value: adapter.readAgentSettings!(result.value) } : result
      } catch { return failure() }
    },
  }
}
