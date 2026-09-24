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
    agentId: 'codexCli',
    createUserScanRequest: () => ({ agentId: 'codexCli', relativePaths: ['.codex'] }),
    interpretUserScan: () => ({ agentId: 'codexCli', rootAvailable: true, resources: [], skippedPaths: [] }),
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
    const result = await runResourceScan('codexCli', f.adapters, f.sources, f.gateway, (state) => { states.push(state) })
    expect(result.ok).toBe(true)
    expect(f.requests).toHaveLength(5)
    expect(f.requests.every((request) => request.agentId === 'codexCli')).toBe(true)
    expect(states.at(-1)).toMatchObject({ kind: 'ready', report: { agentId: 'codexCli' } })
    expect(states.some((state) => state.kind === 'checking')).toBe(true)
  })

  it('取消后不继续扫描，也不发布过期结果', async () => {
    const f = fixture()
    let cancelled = false
    const progress = vi.fn((state: ScanState) => { if (state.kind === 'revealing') cancelled = true })
    await runResourceScan('codexCli', f.adapters, f.sources, f.gateway, progress, () => cancelled)
    expect(f.requests).toHaveLength(1)
    expect(progress.mock.calls.some(([state]) => state.kind === 'ready')).toBe(false)
  })

  it('单个类别扫描失败后记录原因并继续扫描其余类别', async () => {
    const f = fixture()
    const error = { code: 'scanFailed' as const, params: {} }
    const scan = vi.fn(async () => ({ ok: false as const, error }))
    f.gateway.scanUserResources = scan
    const states: ScanState[] = []
    expect(await runResourceScan('codexCli', f.adapters, f.sources, f.gateway, (state) => { states.push(state) })).toEqual(ok(undefined))
    expect(scan).toHaveBeenCalledTimes(5)
    const last = states.at(-1)
    expect(last).toMatchObject({ kind: 'ready' })
    if (last?.kind === 'ready') {
      expect(last.failures).toHaveLength(5)
      expect(last.failures[0]).toEqual({ kind: 'instruction', phase: 'nativeScan', error })
    }
  })

  it('配置解析失败只标记对应类别，后续类别仍会完成', async () => {
    const f = fixture()
    const adapter = {
      agentId: 'codexCli',
      createUserScanRequest: (kind: string) => ({ agentId: 'codexCli', relativePaths: [`.codex/${kind}`] }),
      interpretUserScan: (kind: string) => {
        if (kind === 'mcp') throw new Error('invalid config')
        return { agentId: 'codexCli', rootAvailable: true, resources: [], skippedPaths: [] }
      },
    } as unknown as AgentAdapter
    const states: ScanState[] = []

    await runResourceScan('codexCli', { get: () => adapter, has: () => true }, f.sources, f.gateway, (state) => { states.push(state) })

    const last = states.at(-1)
    expect(f.requests).toHaveLength(5)
    expect(last).toMatchObject({ kind: 'ready' })
    if (last?.kind === 'ready') expect(last.failures).toEqual([{ kind: 'mcp', phase: 'interpret', error: { code: 'scanFailed', params: {} } }])
  })

  it('类别级 scan 为 false 时不读取原生路径，精确规则不进入扫描报告', async () => {
    const f = fixture()
    const adapter = {
      agentId: 'codexCli',
      createUserScanRequest: (kind: string) => ({ agentId: 'codexCli', relativePaths: [`.codex/${kind}`] }),
      interpretUserScan: (kind: string) => ({
        agentId: 'codexCli', rootAvailable: true, skippedPaths: [], resources: kind === 'mcp'
          ? [{ kind: 'mcp', id: 'mcp:private', name: 'private', description: null, transport: 'stdio', sourcePath: '/home/.codex/config.toml', resolvedPath: '/home/.codex/config.toml' }]
          : [],
      }),
    } as unknown as AgentAdapter
    const policies: ResourcePolicies = {
      builtIn: { topRules: [], globalRules: [], agentRules: [
        { agentId: 'codexCli', kind: 'instruction', scan: false },
        { agentId: 'codexCli', kind: 'mcp', resourceId: 'mcp:private', scan: false },
      ] },
      user: { rules: [] },
    }
    const states: ScanState[] = []

    await runResourceScan('codexCli', { get: () => adapter, has: () => true }, f.sources, f.gateway, (state) => { states.push(state) }, () => false, undefined, policies)

    expect(f.requests.map((request) => request.relativePaths)).not.toContainEqual(['.codex/instruction'])
    const ready = states.at(-1)
    expect(ready).toMatchObject({ kind: 'ready', report: { resources: [] } })
  })
})
