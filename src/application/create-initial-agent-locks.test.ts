import { expect, it, vi } from 'vitest'
import { createInitialAgentLocks } from './create-initial-agent-locks'
import { initializationOrganizeOptions } from './initialization-workflow'
import { createOrganizeWorkflow } from './organize-workflow'
import { createAdapterRegistry } from '../app/adapter-registry'
import { createResourceSourceRegistry } from '../app/resource-source-registry'
import type { NativeGateway } from './ports/native-gateway'
import type { AgentConfigurationInput, ProjectSnapshot } from '../contracts/project-write'
import type { ScanReport, ScanSkill } from '../contracts/scan-result'
import type { LibraryResource } from '../contracts/library'
import type { OrganizeExecutionSummaryInput } from './session-load-summary'

const ok = <T>(value: T) => ({ ok: true as const, value })
const execution: OrganizeExecutionSummaryInput = { instructionResult: null, skillResult: null, resourceResult: null, preparedInstructions: null, preparedSkills: null }
const skill = (name: string): ScanSkill => ({ kind: 'skill', id: `skill:${name}`, name, sourcePath: `/home/.claude/skills/${name}`, resolvedPath: `/home/.claude/skills/${name}`, description: null, fullLoadBytes: 1, fullLoadTokens: 1, preloadBytes: 1, preloadTokens: 1, extraFileBytes: 0, extraFileCount: 0 })
const report = (names: string[]): ScanReport => ({ agentId: 'claude', rootAvailable: true, skippedPaths: [], resources: names.map(skill) })
const library = (name: string): LibraryResource => ({ id: `skill/${name}`, name, kind: 'skill', description: '', path: '', tags: [], estimatedTokens: 1 })
function fixture(names = ['demo']) {
  const catalog = { resources: names.map(library), unavailableCount: 0 }
  const createInitialAgentLock = vi.fn(async () => ok(undefined))
  const prepareInitialAgentLock = vi.fn(async (input: AgentConfigurationInput) => {
    const id = input.resources[0].resourceId
    const name = id.slice(6)
    const snapshot: ProjectSnapshot = { input: { ...input, path: '/home' }, projectId: input.agentId, lock: null, lockHash: null,
      files: [{ path: `.claude/skills/${name}`, hash: name === 'different' ? 'other' : name === 'removed' ? null : 'same', bytes: null, executable: false, directory: true }],
      resources: [{ resourceId: id, kind: 'skill', files: [{ path: '', hash: 'same', bytes: null, executable: false, directory: true }] }],
    }
    return ok(snapshot)
  })
  const gateway = { readLibrary: async () => ok(catalog), readAgentLock: vi.fn(async () => ok(null)), prepareInitialAgentLock, createInitialAgentLock } as unknown as NativeGateway
  return { gateway, createInitialAgentLock, prepareInitialAgentLock, catalog }
}
it('copy 或已有同内容 Skill 登记；冲突、已移走、失败未入库和软链接排除', async () => {
  const f = fixture(['demo', 'different', 'removed', 'link'])
  const input = report(['demo', 'different', 'removed', 'failed', 'link'])
  input.symlinkPaths = ['/home/.claude/skills/link']
  expect((await createInitialAgentLocks([input], execution, createAdapterRegistry(), f.gateway)).ok).toBe(true)
  expect(f.createInitialAgentLock.mock.calls[0]).toMatchObject([{ agentId: 'claude', plans: [{ resources: [{ resourceId: 'skill/demo' }] }] }])
  expect(f.prepareInitialAgentLock).toHaveBeenCalledTimes(3)
})
it('已有 Lock 不覆盖；单个 Agent 保存失败不阻止下一个', async () => {
  const f = fixture()
  vi.mocked(f.gateway.readAgentLock!).mockResolvedValueOnce(ok({ schemaVersion: '1.0', agentId: 'claude', updatedAt: '', resources: [], outputs: [] }))
  await createInitialAgentLocks([report(['demo'])], execution, createAdapterRegistry(), f.gateway)
  expect(f.createInitialAgentLock).not.toHaveBeenCalled()
  f.createInitialAgentLock.mockResolvedValueOnce({ ok: false, error: { code: 'operationFailed', params: {} } } as never)
  const result = await createInitialAgentLocks([report([]), { ...report([]), agentId: 'codex' }], execution, createAdapterRegistry(), f.gateway)
  expect(result.ok).toBe(false)
  expect(f.createInitialAgentLock).toHaveBeenCalledTimes(2)
})
it('只有 libraryOnly 时先入库再生成 Lock；policy 禁止项不参与，日常通用流程不生成 Lock', async () => {
  const f = fixture([])
  const calls: string[] = []
  Object.assign(f.gateway, {
    initializeAgeneatData: async () => ok(undefined),
    importLibraryOnly: async () => { calls.push('libraryOnly'); f.catalog.resources.push(library('demo')); return ok(undefined) },
    setInitializationStatus: async () => ok({ status: 'newInstruction' }),
  })
  f.createInitialAgentLock.mockImplementation(async () => { calls.push('lock'); return ok(undefined) })
  const options = initializationOrganizeOptions({ participants: [{ report: report(['demo', 'protected']), selectedKinds: [] }], sharedSkillsSelected: false,
    adapters: createAdapterRegistry(), sources: createResourceSourceRegistry(), gateway: f.gateway, onBackupCreated: vi.fn(), onCompleted: () => { calls.push('complete') },
    resourcePolicies: { builtIn: { globalRules: [], agentRules: [], topRules: [{ agentId: 'claude', kind: 'skill', resourceId: 'skill:protected', organize: false }] }, user: { rules: [] } },
  })
  const workflow = createOrganizeWorkflow(options)
  await workflow.start()
  expect(calls).toEqual([])
  await workflow.startOrganize()
  expect(calls).toEqual(['libraryOnly', 'lock', 'complete'])
  expect(f.prepareInitialAgentLock).toHaveBeenCalledTimes(1)
  const daily = createOrganizeWorkflow({ onCreateBackup: vi.fn(), onLibraryOnly: async () => { calls.push('daily') } })
  await daily.start()
  await daily.startOrganize()
  expect(f.createInitialAgentLock).toHaveBeenCalledTimes(1)
})

it('MCP 仅接纳保留的相同配置，记录 ownedKeys，冲突与缺失静默跳过', async () => {
  const f = fixture([])
  const adapters = createAdapterRegistry()
  const input: ScanReport = { ...report([]), resources: ['same', 'different', 'missing'].map(name => ({ kind: 'mcp', id: `mcp/${name}`, name, description: null, transport: 'stdio', sourcePath: '/home/.claude.json', resolvedPath: '/home/.claude.json' })) }
  f.catalog.resources.push(...['same', 'different', 'missing'].map(name => ({ ...library(name), id: `mcp/${name}`, kind: 'mcp' as const })))
  const bytes = (value: unknown) => [...new TextEncoder().encode(JSON.stringify(value))]
  Object.assign(f.gateway, {
    readSourceSnapshots: async () => ok([{ agentId: 'claude', path: '.claude.json', checksum: 'current', content: JSON.stringify({ mcpServers: { same: { command: 'run' }, different: { command: 'old' } } }), files: [], textFiles: {} }]),
    prepareResources: async (request: import('../contracts/resource-organize').NativePrepareResourceOrganizeRequest) => ok({ apiKeys: [], plugins: [], conflicts: [], mcps: request.mcps.map(item => ({ ...item, resourceId: `mcp/${item.name}`, checksum: 'hash', libraryStatus: 'existing', transport: 'stdio' })) }),
    prepareInitialAgentLock: async (request: AgentConfigurationInput) => {
      const id = request.resources[0].resourceId
      return ok({ input: { ...request, path: '/home' }, projectId: 'claude', lock: null, lockHash: null,
        files: [{ path: '.claude.json', bytes: bytes({ mcpServers: { same: { command: 'run' }, different: { command: 'old' } } }), hash: 'current', executable: false }],
        resources: [{ resourceId: id, kind: 'mcp', files: [{ path: 'resource-meta.json', bytes: bytes({ name: id.slice(4), spec: { connection: { command: 'run' } } }), hash: 'meta', executable: false }] }],
      })
    },
  })
  await createInitialAgentLocks([input], execution, adapters, f.gateway)
  const request = vi.mocked(f.gateway.createInitialAgentLock!).mock.calls[0][0]
  expect(request.plans).toHaveLength(1)
  expect(request.plans[0].resources).toEqual([{ resourceId: 'mcp/same' }])
  expect(request.plans[0].writes[0].ownedKeys).toEqual(['same'])
})

it('Plugin 必须用户级、启用且与 Library upToDate 才能登记', async () => {
  const f = fixture([])
  const adapters = createAdapterRegistry()
  const adapter = adapters.get('claude')!
  // 入库比对已单独覆盖；此处隔离结果以验证登记的状态门槛。 / Isolate ingestion results to verify adoption eligibility.
  vi.spyOn(adapter, 'createResourceOrganizePreparationRequest').mockReturnValue({ mcps: [], plugins: [], apiKeys: [] })
  vi.spyOn(adapter, 'resolveResourceSources').mockReturnValue({ mcps: [], plugins: [], apiKeys: [] })
  Object.assign(f.gateway, { readSourceSnapshots: async () => ok([]), prepareResources: vi.fn() })
  f.catalog.resources.push({ ...library('demo'), kind: 'plugin', id: 'plugin/claude/demo', version: '1' })
  const input: ScanReport = { ...report([]), resources: [{ kind: 'plugin', id: 'plugin:demo', name: 'demo', marketplace: 'market', scope: 'user', enabled: true, version: '1', agentCount: 0, hookFileCount: 0, mcpCount: 0, skillCount: 0, description: null, sourcePath: '/home/.claude/plugins/demo', resolvedPath: '/home/.claude/plugins/demo' }] }
  const bytes = (value: unknown) => [...new TextEncoder().encode(JSON.stringify(value))]
  vi.mocked(f.gateway.prepareInitialAgentLock!).mockImplementation(async request => ok({ input: { ...request, path: '/home' }, projectId: 'claude', lock: null, lockHash: null,
    files: [{ path: '.claude/settings.json', bytes: bytes({ enabledPlugins: { 'demo@market': true } }), hash: 'current', executable: false }],
    resources: [{ resourceId: 'plugin/claude/demo', kind: 'plugin', files: [{ path: 'resource-meta.json', bytes: bytes({ spec: { identifier: 'demo@market' } }), hash: 'meta', executable: false }] }],
  }))
  for (const [libraryAction, userEnabled, expected] of [['update', true, 0], ['register', true, 0], ['upToDate', false, 0], ['upToDate', true, 1]] as const) {
    vi.mocked(f.gateway.prepareResources!).mockResolvedValue(ok({ mcps: [], apiKeys: [], conflicts: [], plugins: [{ libraryAction, userEnabled, resourceId: 'plugin/claude/demo' } as import('../contracts/resource-organize').PreparedPluginCandidate] }))
    await createInitialAgentLocks([input], execution, adapters, f.gateway)
    expect(vi.mocked(f.gateway.createInitialAgentLock!).mock.calls.at(-1)![0].plans).toHaveLength(expected)
  }
})

it('没有新入库项也必须点击 Start Organize 才创建初始化 Lock', async () => {
  const f = fixture(['demo'])
  const own = report(['demo'])
  own.resources = own.resources.map(resource => ({ ...resource, libraryStatus: 'existing' as const }))
  Object.assign(f.gateway, { setInitializationStatus: async () => ok({ status: 'newInstruction' }) })
  const workflow = createOrganizeWorkflow(initializationOrganizeOptions({ participants: [{ report: own, selectedKinds: [] }], sharedSkillsSelected: false,
    adapters: createAdapterRegistry(), sources: createResourceSourceRegistry(), gateway: f.gateway, onBackupCreated: vi.fn(), onCompleted: vi.fn(),
  }))
  await workflow.start()
  expect(f.createInitialAgentLock).not.toHaveBeenCalled()
  await workflow.startOrganize()
  expect(f.createInitialAgentLock).toHaveBeenCalledTimes(1)
})
