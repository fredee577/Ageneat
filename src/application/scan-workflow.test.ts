import { describe, expect, it, vi } from 'vitest'
import { runResourceScan, type ScanState } from './scan-workflow'
import type { AgentAdapter } from './ports/agent-adapter'
import type { NativeGateway } from './ports/native-gateway'
import type { NativeScanRequest } from '../contracts/native-scan'
import { createResourceSourceRegistry } from '../app/resource-source-registry'
import type { ResourcePolicies } from '../contracts/resource-policy'

const ok = <T>(value: T) => ({ ok: true as const, value })
function fixture() {
  const requests: NativeScanRequest[] = []
  const adapter = {
    agentId: 'codex',
    createUserScanRequest: () => ({ agentId: 'codex', relativePaths: ['.codex'] }),
    interpretUserScan: () => ({ agentId: 'codex', rootAvailable: true, resources: [], skippedPaths: [] }),
  } as unknown as AgentAdapter
  const gateway = {
    scanSharedSkills: async () => ok({ agentsRootAvailable: false, files: [], skippedPaths: [], symlinkPaths: [] }),
    scanUserResources: async (request: NativeScanRequest) => { requests.push(request); return ok({ rootAvailable: true, files: [], skippedPaths: [] }) },
  } as unknown as NativeGateway
  return { requests, gateway, adapters: { get: () => adapter, has: () => true }, sources: createResourceSourceRegistry() }
}

describe('扫描流程', () => {
  it('相同应用流程可调用另一个 Adapter，不包含 Claude 分支', async () => {
    const f = fixture()
    const states: ScanState[] = []
    const result = await runResourceScan('codex', f.adapters, f.sources, f.gateway, (state) => { states.push(state) })
    expect(result.ok).toBe(true)
    expect(f.requests).toHaveLength(4)
    expect(f.requests.every((request) => request.agentId === 'codex')).toBe(true)
    expect(states.at(-1)).toMatchObject({ kind: 'ready', report: { agentId: 'codex' } })
    expect(states.some((state) => state.kind === 'checking')).toBe(true)
  })

  it('取消后不继续扫描，也不发布过期结果', async () => {
    const f = fixture()
    let cancelled = false
    const progress = vi.fn((state: ScanState) => { if (state.kind === 'revealing') cancelled = true })
    await runResourceScan('codex', f.adapters, f.sources, f.gateway, progress, () => cancelled)
    expect(f.requests).toHaveLength(1)
    expect(progress.mock.calls.some(([state]) => state.kind === 'ready')).toBe(false)
  })

  it('单个类别扫描失败后记录原因并继续扫描其余类别', async () => {
    const f = fixture()
    const error = { code: 'scanFailed' as const, params: {} }
    const scan = vi.fn(async () => ({ ok: false as const, error }))
    f.gateway.scanUserResources = scan
    const states: ScanState[] = []
    expect(await runResourceScan('codex', f.adapters, f.sources, f.gateway, (state) => { states.push(state) })).toEqual(ok(undefined))
    expect(scan).toHaveBeenCalledTimes(4)
    const last = states.at(-1)
    expect(last).toMatchObject({ kind: 'ready' })
    if (last?.kind === 'ready') {
      expect(last.failures).toHaveLength(4)
      expect(last.failures[0]).toEqual({ kind: 'instruction', phase: 'nativeScan', error })
    }
  })

  it('配置解析失败只标记对应类别，后续类别仍会完成', async () => {
    const f = fixture()
    const adapter = {
      agentId: 'codex',
      createUserScanRequest: (kind: string) => ({ agentId: 'codex', relativePaths: [`.codex/${kind}`] }),
      interpretUserScan: (kind: string) => {
        if (kind === 'mcp') throw new Error('invalid config')
        return { agentId: 'codex', rootAvailable: true, resources: [], skippedPaths: [] }
      },
    } as unknown as AgentAdapter
    const states: ScanState[] = []

    await runResourceScan('codex', { get: () => adapter, has: () => true }, f.sources, f.gateway, (state) => { states.push(state) })

    const last = states.at(-1)
    expect(f.requests.map(request => request.relativePaths)).toEqual(['instruction', 'skill', 'mcp', 'plugin'].map(kind => [`.codex/${kind}`]))
    expect(last).toMatchObject({ kind: 'ready' })
    if (last?.kind === 'ready') expect(last.failures).toEqual([{ kind: 'mcp', phase: 'interpret', error: { code: 'scanFailed', params: {} } }])
  })

  it('类别级 scan 为 false 时不读取原生路径，精确规则不进入扫描报告', async () => {
    const f = fixture()
    const adapter = {
      agentId: 'codex',
      createUserScanRequest: (kind: string) => ({ agentId: 'codex', relativePaths: [`.codex/${kind}`] }),
      interpretUserScan: (kind: string) => ({
        agentId: 'codex', rootAvailable: true, skippedPaths: [], resources: kind === 'mcp'
          ? [{ kind: 'mcp', id: 'mcp:private', name: 'private', description: null, transport: 'stdio', sourcePath: '/home/.codex/config.toml', resolvedPath: '/home/.codex/config.toml' }]
          : [],
      }),
    } as unknown as AgentAdapter
    const policies: ResourcePolicies = {
      builtIn: { topRules: [], globalRules: [], agentRules: [
        { agentId: 'codex', kind: 'instruction', scan: false },
        { agentId: 'codex', kind: 'mcp', resourceId: 'mcp:private', scan: false },
      ] },
      user: { rules: [] },
    }
    const states: ScanState[] = []

    await runResourceScan('codex', { get: () => adapter, has: () => true }, f.sources, f.gateway, (state) => { states.push(state) }, () => false, undefined, policies)

    expect(f.requests.map((request) => request.relativePaths)).not.toContainEqual(['.codex/instruction'])
    const ready = states.at(-1)
    expect(ready).toMatchObject({ kind: 'ready', report: { resources: [] } })
  })
})

describe('Finding 结果扫描分流', () => {
  const discovered = (agentId: 'claude' | 'codex', root: boolean, installed: boolean): import('./find-installed-agents').DiscoveredAgent => ({
    agentId, supported: true, configRoot: root ? `/home/test/.${agentId}` : null, targetRoot: `/home/test/.${agentId}`,
    editions: { desktop: { installed, version: null, manualAdjust: true } },
  })

  it('有目录继续扫描；已安装缺目录只展示；两者都没有则排除', async () => {
    const { planDiscoveredAgentScans } = await import('./scan-workflow')
    expect(planDiscoveredAgentScans([discovered('claude', true, false), discovered('codex', false, true)])).toEqual([
      { agentId: 'claude', kind: 'scan' }, { agentId: 'codex', kind: 'configRootMissing' },
    ])
    expect(planDiscoveredAgentScans([discovered('codex', false, false)])).toEqual([])
    expect(planDiscoveredAgentScans([discovered('codex', true, true)])).toEqual([{ agentId: 'codex', kind: 'scan' }])
  })

  it('全缺目录不调用 Agent 或共享资源扫描，并产生可结束的提示状态', async () => {
    const { runDiscoveredAgentScans, onlyMissingConfigRoots } = await import('./scan-workflow')
    const f = fixture()
    const shared = vi.fn(f.gateway.scanSharedSkills!)
    f.gateway.scanSharedSkills = shared
    const states: ScanState[] = []
    const result = await runDiscoveredAgentScans([discovered('claude', false, true), discovered('codex', false, true)], f.adapters, f.sources, f.gateway, (_id, state) => { states.push(state) })
    expect(result.ok).toBe(true)
    expect(f.requests).toEqual([])
    expect(shared).not.toHaveBeenCalled()
    expect(states).toEqual([{ kind: 'configRootMissing' }, { kind: 'configRootMissing' }])
    expect(onlyMissingConfigRoots(states)).toBe(true)
    expect(onlyMissingConfigRoots([])).toBe(false)
  })

  it('混合结果中只扫描有目录的 Agent，保留未安装但有配置的资源', async () => {
    const { runDiscoveredAgentScans, onlyMissingConfigRoots } = await import('./scan-workflow')
    const f = fixture()
    const states = new Map<string, ScanState>()
    await runDiscoveredAgentScans([discovered('claude', false, true), discovered('codex', true, false)], f.adapters, f.sources, f.gateway, (id, state) => { states.set(id, state) })
    expect(f.requests).toHaveLength(4)
    expect(f.requests.every(request => request.agentId === 'codex')).toBe(true)
    expect(states.get('claude')).toEqual({ kind: 'configRootMissing' })
    expect(states.get('codex')?.kind).toBe('ready')
    expect(onlyMissingConfigRoots([...states.values()])).toBe(false)
  })
})
