import type { AgentInstallations } from '../contracts/agent-discovery'
import type { AgentConfig } from '../contracts/agent-config'
import { executableAgentIds } from '../domain/agent'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'

export function activeAgentIds(installations: AgentInstallations) {
  return executableAgentIds.filter(id => {
    const agent = installations[id]
    return agent?.configRoot && Object.values(agent.editions).some(edition => edition?.installed)
  })
}

export function createDailyAgentDiscovery(gateway: Pick<NativeGateway, 'discoverAgents' | 'readAgentInstallations' | 'saveAgentInstallations'>, registry: AdapterRegistry, config: AgentConfig) {
  let pending: Promise<GatewayResult<AgentInstallations>> | null = null
  const run = async (): Promise<GatewayResult<AgentInstallations>> => {
    try {
      const saved = await gateway.readAgentInstallations?.()
      if (saved && !saved.ok) return saved
      const previous = saved?.ok ? saved.value : {}
      const targets = executableAgentIds.flatMap(id => {
        const target = registry.get(id)?.discovery
        return target && config.agents[id] ? [target] : []
      })
      const result = await gateway.discoverAgents({ agents: targets })
      if (!result.ok) return result
      // 发现缓存仅保留当前支持的标识，失效条目不能阻断整批保存。 / Obsolete discovery entries must not block saving supported agents.
      const next: AgentInstallations = Object.fromEntries(executableAgentIds.flatMap(id => targets.some(target => target.agentId === id) && previous[id] ? [[id, previous[id]]] : []))
      for (const id of executableAgentIds) {
        const found = result.value.agents.find(agent => agent.agentId === id)
        if (!found) continue
        // 读取异常不作为卸载证据；日常检测不沿用手动安装覆盖。 / Read failures are not uninstall evidence; daily checks ignore manual overrides.
        if (found.directoryError) continue
        const editions = Object.fromEntries(Object.entries(found.editions).filter(([edition]) => config.agents[id]?.info.editions.includes(edition as 'cli' | 'desktop')).map(([edition, state]) => {
          const old = previous[id]?.editions[edition as 'cli' | 'desktop']
          const uncertain = !state.installed && (state.launch?.status === 'timeout' || state.launch?.status === 'executionFailed')
          return [edition, uncertain && old ? { ...old, launch: state.launch, manualAdjust: false } : { ...state, manualAdjust: false }]
        }))
        next[id] = { configRoot: found.configRoot, editions }
      }
      if (!gateway.saveAgentInstallations) return { ok: false, error: { code: 'operationFailed', params: {} } }
      const stored = await gateway.saveAgentInstallations(next)
      return stored.ok ? { ok: true, value: next } : stored
    } catch {
      return { ok: false, error: { code: 'operationFailed', params: {} } }
    }
  }
  return { refresh(): Promise<GatewayResult<AgentInstallations>> {
    // 启动与手动刷新合并为一次检测。 / Coalesce startup and manual refresh requests.
    return pending ??= run().finally(() => { pending = null })
  } }
}
