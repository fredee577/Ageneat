import type { NativeGateway } from './ports/native-gateway'
import type { AdapterRegistry } from './ports/adapter-registry'
import { agentDefinitions, type ExecutableAgentId } from '../domain/agent'

export interface DiscoveredAgent {
  agentId: ExecutableAgentId
  executablePath: string | null
  installed: boolean
  supported: boolean
}

export async function findInstalledAgents(
  nativeGateway: NativeGateway,
  adapterRegistry: AdapterRegistry,
) {
  const result = await nativeGateway.discoverAgents({
    agents: agentDefinitions.map((definition) => ({
      agentId: definition.id,
      commandNames: [...definition.commandNames],
    })),
  })
  if (!result.ok) return result

  const installations = new Map(result.value.agents.map((agent) => [agent.agentId, agent]))
  const agents: DiscoveredAgent[] = agentDefinitions.map((definition) => {
    const installation = installations.get(definition.id)
    return {
      agentId: definition.id,
      executablePath: installation?.executablePath ?? null,
      installed: installation?.installed ?? false,
      supported: adapterRegistry.has(definition.id),
    }
  })

  return { ok: true as const, value: agents }
}
