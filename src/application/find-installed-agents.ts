import type { NativeGateway } from './ports/native-gateway'
import type { AdapterRegistry } from './ports/adapter-registry'
import { agentDefinitions, type ExecutableAgentId } from '../domain/agent'

export interface DiscoveredAgent {
  agentId: ExecutableAgentId
  supported: boolean
  configRoot: string | null
  targetRoot: string
  editions: import('../contracts/agent-discovery').SavedAgentInstallation['editions']
  directoryError?: import('../contracts/app-error').AppError
}

export async function findInstalledAgents(
  nativeGateway: Pick<NativeGateway, 'discoverAgents' | 'readAgentInstallations'>,
  adapterRegistry: AdapterRegistry,
  config?: import('../contracts/agent-config').AgentConfig,
) {
  const result = await nativeGateway.discoverAgents({
    agents: agentDefinitions.flatMap((definition) => {
      const target = adapterRegistry.get(definition.id)?.discovery
      return target ? [target] : []
    }),
  })
  if (!result.ok) return result

  const saved = await nativeGateway.readAgentInstallations?.()
  if (saved && !saved.ok) return saved
  const installations = new Map(result.value.agents.map((agent) => [agent.agentId, agent]))
  const agents: DiscoveredAgent[] = agentDefinitions.filter((definition) => adapterRegistry.has(definition.id)).map((definition) => {
    const installation = installations.get(definition.id)
    const adapter = adapterRegistry.get(definition.id)
    const editions = Object.fromEntries(Object.entries(installation?.editions ?? {}).filter(([edition]) => !config || config.agents[definition.id]?.info.editions.includes(edition as 'cli' | 'desktop')).map(([edition, state]) => {
      // 手动结论优先，检测证据仍更新。 / Keep manual decisions while refreshing probe evidence.
      const previous = saved?.ok ? saved.value[definition.id]?.editions[edition as 'cli' | 'desktop'] : undefined
      const installed = previous?.manualAdjust ? previous.installed : state.installed
      return [edition, {
        ...state, installed, manualAdjust: previous?.manualAdjust || state.manualAdjust,
        ...(edition === 'cli' ? { executablePath: state.executablePath ?? null } : {}),
        version: installed && state.version ? adapter?.parseDiscoveryVersion?.(edition as 'cli' | 'desktop', state.version) ?? null : null,
      }]
    }))
    return {
      agentId: definition.id,
      supported: true,
      configRoot: installation?.configRoot ?? null,
      targetRoot: installation?.targetRoot ?? `~/${adapter?.discovery?.configDirectory ?? ""}`,
      editions,
      directoryError: installation?.directoryError,
    }
  })

  return { ok: true as const, value: agents }
}

export function correctEdition(agent: DiscoveredAgent, edition: import('../contracts/agent-discovery').Edition, installed: boolean): DiscoveredAgent {
  const previous = agent.editions?.[edition]
  if (!previous || previous.installed === installed) return agent
  return { ...agent, editions: { ...agent.editions, [edition]: { ...previous, installed, version: null, manualAdjust: true } } }
}

export async function saveDiscoveredAgents(gateway: Pick<NativeGateway, 'saveAgentInstallations'>, agents: DiscoveredAgent[]) {
  const settings = Object.fromEntries(agents.map((agent) => [agent.agentId, { configRoot: agent.configRoot ?? null, editions: agent.editions ?? {} }]))
  if (!gateway.saveAgentInstallations) return { ok: false as const, error: { code: 'operationFailed' as const, params: {} } }
  try { return await gateway.saveAgentInstallations(settings) }
  catch { return { ok: false as const, error: { code: 'operationFailed' as const, params: {} } } }
}

// 配置存在与程序安装互不替代，任一有效即可进入原有资源扫描。 / Either existing configuration or an installed edition can enter resource scanning.
export function canScanAgent(agent: DiscoveredAgent): boolean {
  return agent.supported && (Boolean(agent.configRoot) || Object.values(agent.editions).some(edition => edition?.installed))
}

export function cliLaunchWarnings(agents: readonly DiscoveredAgent[]) {
  return agents.flatMap(agent => {
    const cli = agent.editions.cli
    if (!cli?.installed || !cli.launch || cli.launch.status === 'available') return []
    return [createCliLaunchWarning(agent.agentId, cli.launch, cli.executablePath ?? null)]
  })
}

export function createCliLaunchWarning(agentId: ExecutableAgentId, launch: Pick<import('../contracts/agent-discovery').CliLaunch, 'command' | 'commandPath' | 'status'>, executablePath: string | null) {
  // 修复命令使用普通 Windows 路径，避免扩展路径被误判为 Unix。 / Use regular Windows paths so repair commands select PowerShell quoting.
  const repairPath = (path: string | null) => path?.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\(?=[a-z]:\\)/i, '') ?? null
  executablePath = repairPath(executablePath)
  launch = { ...launch, commandPath: repairPath(launch.commandPath) }
  const fallbackCommand = executablePath ? (/^[A-Za-z]:[\\/]|^\\\\/.test(executablePath)
    ? `& '${executablePath.replaceAll("'", "''")}'`
    : "'" + executablePath.replaceAll("'", "'\\''") + "'") : null
  return { agentId, launch, executablePath, fallbackCommand }
}
