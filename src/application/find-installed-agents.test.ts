import { describe, expect, it, vi } from 'vitest'
import { createScanAdapterRegistry } from '../app/adapter-registry'
import { agentConfig } from '../app/agent-config'
import { canScanAgent, createCliLaunchWarning, cliLaunchWarnings, correctEdition, findInstalledAgents, saveDiscoveredAgents, type DiscoveredAgent } from './find-installed-agents'
import type { AgentDiscoveryResult } from '../contracts/agent-discovery'

const agent: DiscoveredAgent = {
  agentId: 'codex', supported: true, targetRoot: '/test/.codex', configRoot: '/test/.codex',
  editions: { cli: { installed: true, version: '1.2.3', manualAdjust: false }, desktop: { installed: false, version: null, manualAdjust: false } },
}

describe('Finding', () => {
  it('only requests registered adapters and parses their version output', async () => {
    const discovery: AgentDiscoveryResult = { platform: 'macos', agents: [{ ...agent, editions: { cli: { installed: true, version: 'codex-cli 0.155.0-alpha.16.4', manualAdjust: false } } }] }
    const discoverAgents = vi.fn(async () => ({ ok: true as const, value: discovery }))
    const result = await findInstalledAgents({ discoverAgents }, createScanAdapterRegistry(), agentConfig)
    expect(discoverAgents).toHaveBeenCalledWith({ agents: [expect.objectContaining({ agentId: 'claude', configDirectory: '.claude' }), expect.objectContaining({ agentId: 'codex', configDirectory: '.codex' }), expect.objectContaining({ agentId: 'pi', configDirectory: '.pi/agent' })] })
    expect(result.ok && result.value.map(a => a.agentId)).toEqual(['claude', 'codex', 'pi'])
    expect(result.ok && result.value[1]?.editions.cli?.version).toBe('0.155.0-alpha.16.4')
  })

  it('preserves gateway failure', async () => {
    const failure = { ok: false as const, error: { code: 'scanFailed' as const, params: {} } }
    expect(await findInstalledAgents({ discoverAgents: async () => failure }, createScanAdapterRegistry())).toEqual(failure)
  })

  it('marks only the changed edition manual and clears stale versions', () => {
    const changed = correctEdition(agent, 'cli', false)
    expect(changed.editions.cli).toEqual({ installed: false, version: null, manualAdjust: true })
    expect(changed.editions.desktop).toBe(agent.editions.desktop)
    expect(correctEdition(changed, 'cli', true).editions.cli).toEqual({ installed: true, version: null, manualAdjust: true })
    expect(correctEdition(agent, 'cli', true)).toBe(agent)
  })

  it('allows existing configuration even with no installed editions', () => {
    expect(canScanAgent({ ...agent, editions: {} })).toBe(true)
    expect(canScanAgent({ ...agent, configRoot: null })).toBe(true)
    expect(canScanAgent({ ...agent, configRoot: null, editions: {} })).toBe(false)
  })

  it('saves only persistence fields and propagates saving failure', async () => {
    const failure = { ok: false as const, error: { code: 'operationFailed' as const, params: {} } }
    const saveAgentInstallations = vi.fn(async () => failure)
    expect(await saveDiscoveredAgents({ saveAgentInstallations }, [agent])).toEqual(failure)
    expect(saveAgentInstallations).toHaveBeenCalledWith({ codex: { configRoot: agent.configRoot, editions: agent.editions } })
  })

  it('omits unsupported editions according to static configuration', async () => {
    const result = await findInstalledAgents({ discoverAgents: async () => ({ ok: true, value: { platform: 'macos', agents: [agent] } }) }, createScanAdapterRegistry(), { schemaVersion: 2, agents: { codex: { resources: {}, info: { name: 'Codex', logo: '', editions: ['cli'] } } } })
    expect(result.ok && result.value[1]?.editions.desktop).toBeUndefined()
  })
})

it.each([
  ['claude', '2.1.215 (Claude Code)', '2.1.215'],
  ['codex', 'codex-cli 0.158.0-alpha.2.1', '0.158.0-alpha.2.1'],
  ['codex', 'v0.158.0', '0.158.0'],
] as const)('parses %s version output', (id, raw, expected) => {
  expect(createScanAdapterRegistry().get(id)?.parseDiscoveryVersion?.('cli', raw)).toBe(expected)
})


it('手动修正保留命令检测证据；仅本体存在且命令异常时汇总', () => {
  const launch = { command: 'codex', status: 'commandNotFound' as const, commandPath: null, checkedAt: '2026-10-02T08:00:00Z' }
  const found = { ...agent, editions: { cli: { ...agent.editions.cli!, executablePath: '/Applications/ChatGPT.app/codex', launch } } }
  const changed = correctEdition(found, 'cli', false)
  expect(changed.editions.cli).toMatchObject({ installed: false, manualAdjust: true, version: null, launch, executablePath: '/Applications/ChatGPT.app/codex' })
  expect(cliLaunchWarnings([changed, agent])).toEqual([])
  expect(cliLaunchWarnings([found])).toEqual([expect.objectContaining({ agentId: 'codex', fallbackCommand: "'/Applications/ChatGPT.app/codex'", launch })])
  expect(cliLaunchWarnings([{ ...found, editions: { cli: { ...found.editions.cli, launch: { ...launch, status: 'available' } } } }])).toEqual([])
})


it('重扫保留手动安装结论，同时刷新默认配置目录', async () => {
  const result = await findInstalledAgents({
    discoverAgents: async () => ({ ok: true, value: { platform: 'macos', agents: [agent] } }),
    readAgentInstallations: async () => ({ ok: true, value: { codex: { configRoot: null, editions: { cli: { installed: false, version: null, manualAdjust: true } } } } }),
  }, createScanAdapterRegistry(), agentConfig)
  expect(result.ok && result.value[1]).toMatchObject({ configRoot: '/test/.codex', editions: { cli: { installed: false, version: null, manualAdjust: true } } })
})

it('Claude 仅声明 CLI，不能通过手动修正增加 Desktop', () => {
  expect(agentConfig.agents.claude?.info.editions).toEqual(['cli'])
  const target = createScanAdapterRegistry().get('claude')!.discovery!
  expect(target.desktopNames).toEqual([])
  expect(target.desktopBundleIds).toEqual([])
  expect(target.windowsDesktopPaths).toEqual([])
  const cliOnly = { ...agent, agentId: 'claude' as const, editions: { cli: agent.editions.cli } }
  expect(correctEdition(cliOnly, 'desktop', true)).toBe(cliOnly)
})


it.each([
  [String.raw`\\?\C:\Program Files\Agent\agent.exe`, String.raw`C:\Program Files\Agent\agent.exe`],
  [String.raw`\\?\UNC\server\share\agent.exe`, String.raw`\\server\share\agent.exe`],
])('Windows 扩展路径使用正常路径及 PowerShell 修复命令：%s', (source, path) => {
  const warning = createCliLaunchWarning('codex', { command: 'codex', commandPath: source, status: 'executionFailed' }, source)
  expect(warning.executablePath).toBe(path)
  expect(warning.launch.commandPath).toBe(path)
  expect(warning.fallbackCommand).toBe(`& '${path}'`)
})
