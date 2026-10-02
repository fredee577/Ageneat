import { describe, expect, it, vi } from 'vitest'
import { createScanAdapterRegistry } from '../app/adapter-registry'
import { agentConfig } from '../app/agent-config'
import { canScanAgent, correctEdition, findInstalledAgents, saveDiscoveredAgents, type DiscoveredAgent } from './find-installed-agents'
import type { AgentDiscoveryResult } from '../contracts/agent-discovery'

const agent: DiscoveredAgent = {
  agentId: 'codex', supported: true, targetRoot: '/test/.codex', configRoot: '/test/.codex',
  editions: { cli: { installed: true, version: '1.2.3', source: 'auto' }, desktop: { installed: false, version: null, source: 'auto' } },
}

describe('Finding', () => {
  it('only requests registered adapters and parses their version output', async () => {
    const discovery: AgentDiscoveryResult = { platform: 'macos', agents: [{ ...agent, editions: { cli: { installed: true, version: 'codex-cli 0.155.0-alpha.16.4', source: 'auto' } } }] }
    const discoverAgents = vi.fn(async () => ({ ok: true as const, value: discovery }))
    const result = await findInstalledAgents({ discoverAgents }, createScanAdapterRegistry(), agentConfig)
    expect(discoverAgents).toHaveBeenCalledWith({ agents: [expect.objectContaining({ agentId: 'claude', configDirectory: '.claude' }), expect.objectContaining({ agentId: 'codex', configDirectory: '.codex' })] })
    expect(result.ok && result.value.map(a => a.agentId)).toEqual(['claude', 'codex'])
    expect(result.ok && result.value[1]?.editions.cli?.version).toBe('0.155.0-alpha.16.4')
  })

  it('preserves gateway failure', async () => {
    const failure = { ok: false as const, error: { code: 'scanFailed' as const, params: {} } }
    expect(await findInstalledAgents({ discoverAgents: async () => failure }, createScanAdapterRegistry())).toEqual(failure)
  })

  it('marks only the changed edition manual and clears stale versions', () => {
    const changed = correctEdition(agent, 'cli', false)
    expect(changed.editions.cli).toEqual({ installed: false, version: null, source: 'manual' })
    expect(changed.editions.desktop).toBe(agent.editions.desktop)
    expect(correctEdition(changed, 'cli', true).editions.cli).toEqual({ installed: true, version: null, source: 'manual' })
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
    const result = await findInstalledAgents({ discoverAgents: async () => ({ ok: true, value: { platform: 'macos', agents: [agent] } }) }, createScanAdapterRegistry(), { schemaVersion: 1, agents: { codex: { info: { name: 'Codex', logo: '', editions: ['cli'] } } } })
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
