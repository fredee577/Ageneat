import { describe, expect, it, vi } from 'vitest'
import { organizeItem } from '../contracts/organize-report'
import { prepareBatchInstructions, organizeBatchInstructions } from './organize-instructions'
import { prepareBatchResources, organizeBatchResources } from './organize-resources'
import { organizeBatchSkills } from './organize-skills'
import { createOrganizeBatchBackup } from './create-user-backup'
import { createAdapterRegistry } from '../app/adapter-registry'
import { createResourceSourceRegistry } from '../app/resource-source-registry'
import type { NativeGateway } from './ports/native-gateway'
import type { ScanReport } from '../contracts/scan-result'
import type { PreparedSkillCandidate } from '../contracts/skill-organize'
import type { NativePrepareResourceOrganizeResult } from '../contracts/resource-organize'
import { relatedGroups } from './organize-outcome'
import fixture from '../../test/fixtures/resource-plan.json'

const ok = <T>(value: T) => ({ ok: true as const, value })
const backup = { backupId: 'test', backupPath: '', agentIds: [], agentBackups: [], entries: [] }
const adapters = createAdapterRegistry()
const report: ScanReport = { agentId: 'claudeCli', rootAvailable: true, resources: [], skippedPaths: [] }
const failure = { code: 'filePermissionDenied' as const, params: { effect: 'unchanged', sourcePath: '.claude/rules/bad.md', operation: 'readSource' } }
const instruction = (originalPath: string) => ({ originalPath, sourceType: 'rule' as const, checksum: 'hash', moduleFileName: 'rule.md', resourceId: `instruction/${originalPath}` })
const skill = (name: string, overrides: Partial<PreparedSkillCandidate> = {}): PreparedSkillCandidate => ({
  agentId: 'claudeCli', originalPath: `.claude/skills/${name}`, expectedEntryType: 'directory', sourceMode: 'move', removeSource: true,
  checksum: 'hash', description: '', entityScope: 'source', importOrigin: 'native', libraryStatus: 'new', resolvedEntityPath: `.claude/skills/${name}`, resourceId: `skill/${name}`, skillName: name, ...overrides,
})

function instructionReport(): ScanReport {
  return { ...report, resources: ['bad', 'good'].map((name) => ({ kind: 'instruction', type: 'rule', name, sourcePath: `/home/.claude/rules/${name}.md`, fullLoadBytes: 10, fullLoadTokens: 2 })) } as ScanReport
}

describe('整理局部失败隔离', () => {
  it('预检排除失败 Instruction，并保留成功候选', async () => {
    const gateway = { initializeAgeneatData: async () => ok(undefined), prepareInstructions: vi.fn(async (request) => request.sources[0].originalPath.includes('bad') ? { ok: false, error: failure } : ok({ candidates: [instruction(request.sources[0].originalPath)] })) } as unknown as NativeGateway
    const result = await prepareBatchInstructions([instructionReport()], adapters, gateway)
    expect(result).toMatchObject({ ok: true, value: { candidates: [{ originalPath: '.claude/rules/good.md', agentId: 'claudeCli' }], issues: [{ sourcePath: '.claude/rules/bad.md', phase: 'preflight', effect: 'unchanged' }] } })
  })

  it('执行失败的 Instruction 不阻断下一来源，也不丢失成功结果', async () => {
    const calls: string[] = []
    const gateway = { organizeInstructions: async (request: { sources: { originalPath: string }[] }) => {
      const path = request.sources[0].originalPath; calls.push(path)
      return path.includes('bad') ? { ok: false, error: failure } : ok({ modules: [{ ...instruction(path), sourceAction: 'remove' }] })
    } } as unknown as NativeGateway
    const result = await organizeBatchInstructions([instructionReport()], backup, { candidates: [instruction('.claude/rules/bad.md'), instruction('.claude/rules/good.md')] }, adapters, gateway)
    expect(calls).toEqual(['.claude/rules/bad.md', '.claude/rules/good.md'])
    expect(result).toMatchObject({ ok: true, value: { modules: [{ originalPath: '.claude/rules/good.md' }], outcomes: [{ status: 'failed' }, { status: 'done' }] } })
  })

  it('配置内单个 MCP 无效时，仅排除该候选，快照只读取一次', async () => {
    const adapter = adapters.get('claudeCli')!
    const own = { ...report, resources: ['bad', 'github'].map((name) => ({ kind: 'mcp', name, sourcePath: '/home/.claude.json', transport: 'stdio' })) } as ScanReport
    const readSourceSnapshots = vi.fn(async () => ok([fixture.snapshots[0]]))
    const gateway = { initializeAgeneatData: async () => ok(undefined), readSourceSnapshots,
      prepareResources: async (request: { mcps: object[] }) => ok({ mcps: request.mcps.map((item) => ({ ...item, checksum: 'hash', libraryStatus: 'new', resourceId: 'mcp/github', transport: 'stdio' })), plugins: [], apiKeys: [], conflicts: [] }),
    } as unknown as NativeGateway
    expect(adapter.createResourceOrganizePreparationRequest(own, ['mcp']).mcps).toHaveLength(2)
    const result = await prepareBatchResources([{ report: own, selectedKinds: ['mcp'] }], adapters, gateway)
    expect(result).toMatchObject({ ok: true, value: { mcps: [{ name: 'github' }], issues: [{ name: 'bad', kind: 'mcp', sourcePath: '.claude.json' }] } })
    expect(readSourceSnapshots).toHaveBeenCalledTimes(1)
  })

  it('Skill 同实体软链接共同执行，独立项失败后继续下一组', async () => {
    const candidates = [skill('bad'), skill('good'), skill('alias', { resolvedEntityPath: '.claude/skills/good', expectedEntryType: 'symlink', sourceMode: 'copy', entityScope: 'scannedTarget' })]
    const calls: string[][] = []
    const gateway = { readSourceSnapshots: vi.fn(), organizeSkills: async (request: { candidates: PreparedSkillCandidate[] }) => {
      calls.push(request.candidates.map((item) => item.skillName))
      return request.candidates[0].skillName === 'bad' ? { ok: false, error: { ...failure, params: { ...failure.params, sourcePath: '.claude/skills/bad' } } } : ok({ skills: request.candidates.map((item) => ({ ...item, libraryPath: `skills/${item.skillName}` })) })
    } } as unknown as NativeGateway
    const result = await organizeBatchSkills([report], backup, { candidates, conflicts: [] }, [], adapters, gateway)
    expect(calls).toEqual([['bad'], ['good', 'alias']])
    expect(result).toMatchObject({ ok: true, value: { outcomes: [{ status: 'failed' }, { status: 'done' }, { status: 'done' }] } })
  })

  it('共享配置中的 MCP 保持一次写入，失败不会继续提交该组配置', async () => {
    const source = fixture.snapshots[0] as import('../contracts/source-snapshot').SourceSnapshot
    const prepared: NativePrepareResourceOrganizeResult = { mcps: ['one', 'two'].map((name) => ({ agentId: 'claudeCli', name, originalPath: source.path, source, definition: { command: 'test' }, definitionTransport: 'stdio', checksum: 'hash', libraryStatus: 'new', resourceId: `mcp/${name}`, transport: 'stdio' })), plugins: [], apiKeys: [], conflicts: [] }
    const organizeResources = vi.fn(async () => ({ ok: false as const, error: { code: 'preconditionFailed' as const, params: { effect: 'unchanged', sourcePath: source.path, itemName: 'two' } } }))
    const result = await organizeBatchResources([{ report, selectedKinds: ['mcp'] }], backup, prepared, [], adapters, { organizeResources } as unknown as NativeGateway)
    expect(organizeResources).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ ok: true, value: { issues: [{ name: 'two' }], outcomes: [{ status: 'failed', name: 'two' }, { status: 'skipped', name: 'one' }] } })
  })

  it('被预检排除的配置不进入备份，存活 Skill 的配置仍保留', async () => {
    const createUserBackup = vi.fn(async () => ok(backup))
    const gateway = { initializeAgeneatData: async () => ok(undefined), createUserBackup } as unknown as NativeGateway
    const own = { ...report, resources: [{ kind: 'plugin', name: 'bad', sourcePath: '/home/.claude/plugins/bad' }] } as ScanReport
    await createOrganizeBatchBackup([{ report: own, selectedKinds: ['plugin'] }], adapters, createResourceSourceRegistry(), gateway, 'move', [], [], undefined, { mcps: [], plugins: [], apiKeys: [], conflicts: [] })
    expect(createUserBackup).toHaveBeenCalledWith({ plans: [{ agentId: 'claudeCli', entries: [] }] })
  })

  it('关联分组保持输入顺序，避免改变同批冲突的先后关系', () => {
    const items = [{ keys: ['a'] }, { keys: ['b'] }, { keys: ['a', 'b'] }, { keys: ['c'] }]
    expect(relatedGroups(items, (item) => item.keys)).toEqual([items.slice(0, 3), [items[3]]])
    expect(organizeItem('mcp', 'claudeCli', '.claude.json', 'same').itemId).not.toBe(organizeItem('mcp', 'codexCli', '.codex/config.toml', 'same').itemId)
  })
})

describe('延后配置写入边界', () => {
  async function fixtureOptions(skillFails: boolean, resourceFails: boolean) {
    const { initializationOrganizeOptions } = await import('./initialization-workflow')
    const own = { agentId: 'codexCli', rootAvailable: true, skippedPaths: [], resources: [
      { kind: 'skill', id: 'skill/review', name: 'review', sourcePath: '/home/.codex/skills/review', resolvedPath: '/home/.codex/skills/review', description: '', extraFileBytes: 0, extraFileCount: 0, fullLoadBytes: 0, fullLoadTokens: 0, preloadBytes: 0, preloadTokens: 0 },
      { kind: 'mcp', id: 'mcp/demo', name: 'demo', origin: 'user', sourcePath: '/home/.codex/config.toml', resolvedPath: '/home/.codex/config.toml', description: '', transport: 'stdio' },
    ] } as ScanReport
    const content = '[[skills.config]]\npath = "/home/.codex/skills/review/SKILL.md"\nenabled = true\n[mcp_servers.demo]\ncommand = "demo"\n'
    const organizeResources = vi.fn(async () => resourceFails ? { ok: false as const, error: { code: 'filePermissionDenied' as const, params: { effect: 'unchanged', sourcePath: '.codex/config.toml', itemName: 'demo' } } } : ok({ mcps: [], plugins: [], apiKeys: [] }))
    const gateway = {
      initializeAgeneatData: async () => ok(undefined), setInitializationStatus: async () => ok({ status: 'organize' }),
      prepareSkills: async () => ok({ candidates: [skill('review', { agentId: 'codexCli', originalPath: '.codex/skills/review', resolvedEntityPath: '.codex/skills/review' })], conflicts: [] }),
      readSourceSnapshots: async () => ok([{ agentId: 'codexCli', path: '.codex/config.toml', checksum: 'hash', content, files: [], textFiles: {} }]),
      prepareResources: async (request: { mcps: object[] }) => ok({ mcps: request.mcps.map((candidate) => ({ ...candidate, checksum: 'hash', libraryStatus: 'new', resourceId: 'mcp/demo', transport: 'stdio' })), plugins: [], apiKeys: [], conflicts: [] }),
      organizeSkills: async () => skillFails ? { ok: false, error: { code: 'filePermissionDenied', params: { effect: 'unchanged', sourcePath: '.codex/skills/review' } } } : ok({ skills: [{ agentId: 'codexCli', originalPath: '.codex/skills/review', libraryPath: 'skills/review', resourceId: 'skill/review', sourceMode: 'move' }] }),
      organizeResources,
    } as unknown as NativeGateway
    const options = initializationOrganizeOptions({ participants: [{ report: own, selectedKinds: ['skill', 'mcp'] }], sharedSkillsSelected: false, adapters, sources: createResourceSourceRegistry(), gateway, onBackupCreated: () => undefined, onCompleted: () => undefined })
    const preparedSkills = await options.onPrepareSkills!()
    const resources = await options.onPrepareResources!()
    if (!preparedSkills.ok || !resources.ok) throw new Error('预检应成功')
    await options.onOrganizeSkills!(backup, preparedSkills.value, [])
    const result = await options.onOrganizeResources!(backup, resources.value, [])
    return { result, organizeResources }
  }

  it('Skill 失败后，MCP 配置更新保留失败 Skill 的配置条目', async () => {
    const { organizeResources } = await fixtureOptions(true, false)
    const request = (organizeResources.mock.calls as unknown as [{ nativeWrites: { content: string }[] }][])[0][0]
    expect(request.nativeWrites[0].content).toContain('[[skills.config]]')
    expect(request.nativeWrites[0].content).not.toContain('[mcp_servers.demo]')
  })

  it('Skill 已迁移但延后配置提交失败时，标记 Skill 部分失败', async () => {
    const { result } = await fixtureOptions(false, true)
    expect(result).toMatchObject({ ok: true, value: { issues: expect.arrayContaining([expect.objectContaining({ kind: 'skill', effect: 'partial', error: expect.objectContaining({ params: expect.objectContaining({ reason: 'deferredSettingsFailed' }) }) })]) } })
  })
})

it('API Key 在配置改写前独立收录，不把 MCP 与密钥登记合并为同一执行组', async () => {
  const source = fixture.snapshots[0] as import('../contracts/source-snapshot').SourceSnapshot
  const apiSource = fixture.snapshots[1] as import('../contracts/source-snapshot').SourceSnapshot
  const prepared: NativePrepareResourceOrganizeResult = {
    mcps: [{ ...fixture.resolved.mcps[0], source, checksum: 'hash', libraryStatus: 'new', resourceId: 'mcp/github', transport: 'stdio' }], plugins: [], conflicts: [],
    apiKeys: [{ agentId: 'claudeCli', originalPath: apiSource.path, source: apiSource, keyName: 'KEY', value: 'secret', baseUrl: null, maskedValue: '***', libraryStatus: 'new' }],
  } as NativePrepareResourceOrganizeResult
  const requests: { mcps: unknown[]; apiKeys: unknown[]; nativeWrites: unknown[] }[] = []
  const gateway = { organizeResources: async (request: typeof requests[number]) => { requests.push(request); return ok({ mcps: [], plugins: [], apiKeys: [] }) } } as unknown as NativeGateway
  await organizeBatchResources([{ report, selectedKinds: ['mcp', 'apiKey'] }], backup, prepared, [], adapters, gateway)
  expect(requests).toHaveLength(2)
  expect(requests[0].apiKeys).toHaveLength(1)
  expect(requests[0].nativeWrites).toHaveLength(0)
  expect(requests[1].mcps).toHaveLength(1)
  expect(requests[1].apiKeys).toHaveLength(0)
})
