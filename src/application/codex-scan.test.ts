import { describe, expect, it, vi } from 'vitest'
import { createAdapterRegistry, createScanAdapterRegistry } from '../app/adapter-registry'
import { createResourceSourceRegistry } from '../app/resource-source-registry'
import type { NativeGateway } from './ports/native-gateway'
import { runInstalledAgentScans, runResourceScan, type ScanState } from './scan-workflow'
import { prepareInstructions } from './organize-instructions'
import { prepareResources } from './organize-resources'
import { prepareSkills } from './organize-skills'
import { prepareNewInstruction } from './new-instruction-prepare'
import { createUserBackup } from './create-user-backup'
import type { NativeScanRequest } from '../contracts/native-scan'

const ok = <T>(value: T) => ({ ok: true as const, value })
const adapters = createScanAdapterRegistry()
const writeAdapters = createAdapterRegistry()
const sources = createResourceSourceRegistry()
function fixture(rootAvailable = true) {
  const touched = vi.fn(() => { throw new Error('扫描不能调用整理或写入') })
  const read = vi.fn(async (request: NativeScanRequest) => ok({ rootAvailable, files: rootAvailable && request.relativePaths.includes('.codex/config.toml') ? [{ sourcePath: '/home/test/.codex/config.toml', resolvedPath: '/home/test/.codex/config.toml', sizeBytes: 1, content: '[mcp_servers.demo]\ncommand = "node"' }] : [], skippedPaths: [] }))
  const shared = vi.fn(async () => ok({ agentsRootAvailable: true, files: [{ sourcePath: '/home/test/.agents/skills/demo/SKILL.md', resolvedPath: '/home/test/.agents/skills/demo/SKILL.md', sizeBytes: 4, content: 'demo' }], skippedPaths: [] }))
  const gateway = new Proxy({ scanUserResources: read, scanSharedSkills: shared }, { get: (target, name) => name in target ? target[name as keyof typeof target] : typeof name === 'string' && (name.startsWith('prepare') || name === 'readSourceSnapshots') ? undefined : touched }) as unknown as NativeGateway
  return { gateway, touched, read, shared }
}

describe('Codex Finding → Scan 边界', () => {
  it('批量扫描的共享来源预检查只执行一次', async () => {
    const f = fixture(false)
    const prepareSkills = vi.fn(async () => ok({ candidates: [] }))
    const gateway = { scanUserResources: f.read, scanSharedSkills: f.shared, prepareSkills } as unknown as NativeGateway
    await runInstalledAgentScans(['claudeCli', 'codexCli'], adapters, sources, gateway, () => {})
    expect(prepareSkills).toHaveBeenCalledTimes(1)
    expect(f.shared).toHaveBeenCalledTimes(1)
  })

  it('失败标明 Agent，后续 Agent 仍完成', async () => {
    const f = fixture(false)
    f.read.mockImplementationOnce(async () => { throw new Error('read failed') })
    const completed: string[] = []
    const errors = vi.fn()
    const result = await runInstalledAgentScans(['claudeCli', 'codexCli'], adapters, sources, f.gateway, (id, state) => {
      if (state.kind === 'ready') completed.push(id)
    }, () => false, errors)
    expect(result.ok).toBe(false)
    expect(errors).toHaveBeenCalledWith('claudeCli', { code: 'scanFailed', params: {} })
    expect(completed).toEqual(['codexCli'])
    expect(f.shared).toHaveBeenCalledTimes(1)
  })

  it('移除 picker 后扫描全部已发现 Agent，共享来源只读一次', async () => {
    const f = fixture(false)
    const completed: string[] = []
    const sharedAnimations: string[] = []
    const result = await runInstalledAgentScans(['claudeCli', 'codexCli', 'codexCli'], adapters, sources, f.gateway, (id, state) => {
      if (state.kind === 'ready') completed.push(id)
      if (state.kind === 'scanning' && state.activeSharedSkillSource) sharedAnimations.push(id)
    })
    expect(result.ok).toBe(true)
    expect(completed).toEqual(['claudeCli', 'codexCli'])
    expect(sharedAnimations).toEqual(['claudeCli'])
    expect(f.read.mock.calls.map(([request]) => request.agentId)).toEqual(['claudeCli', 'codexCli'])
    expect(f.shared).toHaveBeenCalledTimes(1)
    expect(f.touched).not.toHaveBeenCalled()
  })

  it('取消后不继续扫描下一个 Agent', async () => {
    const f = fixture(false)
    let cancelled = false
    await runInstalledAgentScans(['claudeCli', 'codexCli'], adapters, sources, f.gateway, (_id, state) => {
      if (state.kind === 'ready') cancelled = true
    }, () => cancelled)
    expect(f.read.mock.calls.map(([request]) => request.agentId)).toEqual(['claudeCli'])
  })
  it('完整扫描只读取资源，共享来源只扫描一次，保持原报告字段', async () => {
    const f = fixture()
    const states: ScanState[] = []
    expect(await runResourceScan('codexCli', adapters, sources, f.gateway, (state) => { states.push(state) })).toEqual(ok(undefined))
    expect(f.read).toHaveBeenCalledTimes(5)
    expect(f.shared).toHaveBeenCalledTimes(1)
    expect(f.touched).not.toHaveBeenCalled()
    const last = states.at(-1)
    expect(last).toMatchObject({ kind: 'ready', report: { agentId: 'codexCli', resources: [{ kind: 'mcp', name: 'demo' }] }, sharedSkillReport: { resources: [{ name: 'demo' }] } })
    if (last?.kind === 'ready') expect(last.report).not.toHaveProperty('diagnostics')
  })

  it('Codex 根目录不存在时，共享 Skill 仍保留', async () => {
    const f = fixture(false)
    const states: ScanState[] = []
    await runResourceScan('codexCli', adapters, sources, f.gateway, (state) => { states.push(state) })
    expect(states.at(-1)).toMatchObject({ kind: 'ready', report: { rootAvailable: false, resources: [] }, sharedSkillReport: { resources: [{ name: 'demo' }] } })
    expect(f.touched).not.toHaveBeenCalled()
  })

  it('绕过界面直接调用整理入口也不能写入，包括共享 Skill', async () => {
    const f = fixture()
    const report = { agentId: 'codexCli' as const, rootAvailable: true, resources: [], skippedPaths: [] }
    const results = await Promise.all([
      prepareInstructions(report, writeAdapters, f.gateway), prepareResources(report, ['mcp'], writeAdapters, f.gateway),
      prepareSkills(report, writeAdapters, f.gateway), prepareNewInstruction(report, writeAdapters, f.gateway),
      createUserBackup('codexCli', report, ['skill'], writeAdapters, f.gateway),
    ])
    expect(results.every((result) => !result.ok && result.error.code === 'unsupported')).toBe(true)
    expect(f.touched).not.toHaveBeenCalled()
  })
})
