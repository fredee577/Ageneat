import type { CliLaunch } from '../contracts/agent-discovery'
import type { ExecutableAgentId } from '../domain/agent'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway } from './ports/native-gateway'

export type LaunchCommandCheck = Pick<CliLaunch, 'command' | 'commandPath'> & { status: CliLaunch['status'] | 'unsupported' }

export function createLaunchCommandChecker(registry: AdapterRegistry, gateway: Pick<NativeGateway, 'discoverAgents'>) {
  const cache = new Map<ExecutableAgentId, { version: string | null; result: Promise<LaunchCommandCheck> }>()
  const probe = async (agentId: ExecutableAgentId): Promise<LaunchCommandCheck> => {
    const target = registry.get(agentId)?.discovery
    const command = target?.launch?.command ?? '—'
    if (!target?.launch) return { command, commandPath: null, status: 'unsupported' }
    // 卡片仅查询 CLI，避免桌面发现唤起应用；不保存安装状态。 / Probe CLI only to avoid desktop activation; do not persist installations.
    try {
      const result = await gateway.discoverAgents({ agents: [target], cliOnly: true })
      if (result.ok) {
        const launch = result.value.agents.find(agent => agent.agentId === agentId)?.editions.cli?.launch
        if (launch) return launch
      }
    } catch { /* 检测失败仅反馈状态。 / Report probe failure as status. */ }
    return { command, commandPath: null, status: 'executionFailed' }
  }
  return (agentId: ExecutableAgentId, version: string | null, force = false): Promise<LaunchCommandCheck> => {
    const cached = cache.get(agentId)
    // 同版本复用结果及进行中的探测，手动刷新可绕过缓存。 / Reuse same-version results and pending probes unless manually refreshed.
    if (!force && cached?.version === version) return cached.result
    const result = probe(agentId)
    cache.set(agentId, { version, result })
    return result
  }
}
