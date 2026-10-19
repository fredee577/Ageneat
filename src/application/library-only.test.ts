import { expect, it, vi } from 'vitest'
import { initializationOrganizeOptions } from './initialization-workflow'
import { createAdapterRegistry } from '../app/adapter-registry'
import { createResourceSourceRegistry } from '../app/resource-source-registry'
import type { NativeGateway } from './ports/native-gateway'
import type { ScanReport, ScanSkill } from '../contracts/scan-result'

const skill = (name: string): ScanSkill => ({ kind: 'skill', id: `skill:${name}`, name, description: null, sourcePath: `/home/test/.claude/skills/${name}`, resolvedPath: `/home/test/.claude/skills/${name}`, extraFileBytes: 0, extraFileCount: 0, fullLoadBytes: 1, fullLoadTokens: 1, preloadBytes: 1, preloadTokens: 1 })
const report: ScanReport = { agentId: 'claude', rootAvailable: true, skippedPaths: [], resources: [skill('first'), skill('second')] }
const ok = <T>(value: T) => ({ ok: true as const, value })

function fixture(selectedKinds: Array<'skill'> = [], protectedName?: string) {
  const importLibraryOnly = vi.fn().mockResolvedValue(ok(undefined))
  const gateway = { importLibraryOnly, initializeAgeneatData: vi.fn(async () => ok(undefined)) } as unknown as NativeGateway
  const options = initializationOrganizeOptions({ participants: [{ report, selectedKinds }], sharedSkillsSelected: false, adapters: createAdapterRegistry(), sources: createResourceSourceRegistry(), gateway, onBackupCreated: vi.fn(), onCompleted: vi.fn(),
    resourcePolicies: { builtIn: { topRules: protectedName ? [{ agentId: 'claude', kind: 'skill', resourceId: `skill:${protectedName}`, import: false }] : [], globalRules: [], agentRules: [] }, user: { rules: [] } },
  })
  return { options, importLibraryOnly }
}

it('未选的新 Skill 仅提交复制入库契约，单项失败继续', async () => {
  const { options, importLibraryOnly } = fixture()
  importLibraryOnly.mockResolvedValueOnce({ ok: false, error: { code: 'operationFailed', params: {} } })
  await options.onLibraryOnly!()
  expect(importLibraryOnly.mock.calls.map(([request]) => request)).toEqual(['first', 'second'].map(name => ({ kind: 'skill', candidate: { agentId: 'claude', originalPath: `.claude/skills/${name}`, expectedEntryType: 'directory' } })))
  expect(options.onPrepareSkills).toBeUndefined()
})

it('选中项不进入 libraryOnly，policy 禁止项也不进入', async () => {
  const selected = fixture(['skill'])
  await selected.options.onLibraryOnly!()
  expect(selected.importLibraryOnly).not.toHaveBeenCalled()
  const { options, importLibraryOnly } = fixture([], 'first')
  await options.onLibraryOnly!()
  expect(importLibraryOnly).toHaveBeenCalledTimes(1)
  expect(importLibraryOnly.mock.calls[0]![0].candidate.originalPath).toContain('second')
})

it('共享存储失败时停止后续静默写入', async () => {
  const { options, importLibraryOnly } = fixture()
  importLibraryOnly.mockResolvedValue({ ok: false, error: { code: 'operationFailed', params: { reason: 'libraryOnlyStorageUnavailable' } } })
  await options.onLibraryOnly!()
  expect(importLibraryOnly).toHaveBeenCalledTimes(1)
})

it('Instruction 不进入静默入库，共享 Skill 未选时只复制且受 policy 限制', async () => {
  const importLibraryOnly = vi.fn().mockResolvedValue(ok(undefined))
  const sharedSkill = { ...skill('shared'), sourcePath: '/home/test/.agents/skills/shared', resolvedPath: '/home/test/.agents/skills/shared' }
  const input = {
    participants: [{ report: { ...report, resources: [{ kind: 'instruction' as const, id: 'instruction/main', name: 'CLAUDE.md', type: 'main' as const, importOrigin: null, fullLoadBytes: 1, fullLoadTokens: 1, sourcePath: '/home/test/.claude/CLAUDE.md', resolvedPath: '/home/test/.claude/CLAUDE.md' }] }, selectedKinds: [] }],
    sharedSkillReport: { sourceId: 'agentsSharedSkills' as const, agentsRootAvailable: true, resources: [sharedSkill], skippedPaths: [], symlinkPaths: [] },
    sharedSkillsSelected: false, adapters: createAdapterRegistry(), sources: createResourceSourceRegistry(), gateway: { importLibraryOnly, initializeAgeneatData: async () => ok(undefined) } as unknown as NativeGateway,
    onBackupCreated: vi.fn(), onCompleted: vi.fn(),
  }
  const options = initializationOrganizeOptions(input)
  expect(options.onPrepareSkills).toBeUndefined()
  expect(options.onPrepareInstructions).toBeUndefined()
  await options.onLibraryOnly!()
  expect(importLibraryOnly).toHaveBeenCalledWith({ kind: 'skill', candidate: { agentId: 'agentsSharedSkills', originalPath: '.agents/skills/shared', expectedEntryType: 'directory' } })
  const protectedOptions = initializationOrganizeOptions({ ...input, resourcePolicies: { builtIn: { topRules: [], globalRules: [{ kind: 'skill', import: false }], agentRules: [] }, user: { rules: [] } } })
  importLibraryOnly.mockClear()
  await protectedOptions.onLibraryOnly!()
  expect(importLibraryOnly).not.toHaveBeenCalled()
})

it('未选 MCP 通过 Adapter 读取最新快照，仅提交入库请求', async () => {
  const { importUnselectedResources } = await import('./library-only')
  const fixture = (await import('../../test/fixtures/resource-plan.json')).default
  const importLibraryOnly = vi.fn().mockResolvedValue(ok(undefined))
  const readSourceSnapshots = vi.fn(async (references: { path: string }[]) => ok(fixture.snapshots.filter(snapshot => references.some(reference => reference.path === snapshot.path))))
  const own: ScanReport = { ...report, resources: [
    { kind: 'mcp', id: 'mcp/github', name: 'github', description: null, transport: 'stdio', sourcePath: '/home/test/.claude.json', resolvedPath: '/home/test/.claude.json' },
  ] }
  await importUnselectedResources([{ report: own, selectedKinds: [] }], undefined, createAdapterRegistry(), createResourceSourceRegistry(), { initializeAgeneatData: async () => ok(undefined), readSourceSnapshots, importLibraryOnly } as unknown as NativeGateway)
  expect(importLibraryOnly.mock.calls.map(([request]) => request.kind)).toEqual(['mcp'])
  expect(importLibraryOnly.mock.calls.every(([request]) => !('backupId' in request) && !('nativeWrites' in request))).toBe(true)
})

it('扫描已确认存在的未选资源不形成入库执行项', async () => {
  const { importUnselectedResources } = await import('./library-only')
  const importLibraryOnly = vi.fn()
  await importUnselectedResources([{ report: { ...report, resources: report.resources.map(resource => ({ ...resource, libraryStatus: 'existing' as const })) }, selectedKinds: [] }], undefined, createAdapterRegistry(), createResourceSourceRegistry(), { initializeAgeneatData: async () => ok(undefined), importLibraryOnly } as unknown as NativeGateway)
  expect(importLibraryOnly).not.toHaveBeenCalled()
})

it('选中的只读 MCP 仍仅入库，不进入原生整理', async () => {
  const fixture = (await import('../../test/fixtures/resource-plan.json')).default
  const importLibraryOnly = vi.fn().mockResolvedValue(ok(undefined))
  const readSourceSnapshots = vi.fn(async () => ok(fixture.snapshots))
  const options = initializationOrganizeOptions({
    report: { ...report, resources: [{ kind: 'mcp', id: 'mcp:github', name: 'github', description: null, transport: 'stdio', sourcePath: '/home/test/.claude.json', resolvedPath: '/home/test/.claude.json' }] },
    selectedKinds: ['mcp'], sharedSkillsSelected: false,
    adapters: createAdapterRegistry(), sources: createResourceSourceRegistry(),
    gateway: { initializeAgeneatData: async () => ok(undefined), readSourceSnapshots, importLibraryOnly } as unknown as NativeGateway,
    resourcePolicies: { builtIn: { topRules: [{ agentId: 'claude', kind: 'mcp', resourceId: 'mcp:github', scan: true, import: true, access: 'readOnly' }], globalRules: [], agentRules: [] }, user: { rules: [] } },
    onBackupCreated: vi.fn(), onCompleted: vi.fn(),
  })
  await options.onLibraryOnly!()
  expect(importLibraryOnly).toHaveBeenCalledTimes(1)
  expect(importLibraryOnly.mock.calls[0][0].kind).toBe('mcp')
  expect(options.protectedResources).toHaveLength(1)
})

it.each([{ selectedKinds: [] }, { selectedKinds: ['mcp'] }] as const)('Codex 宿主 MCP 在选择 $selectedKinds 时均可只读入库', async ({ selectedKinds }) => {
  const { builtInResourcePolicies } = await import('../app/resource-policy-services')
  const content = '[mcp_servers.node_repl]\ncommand = "/Applications/ChatGPT.app/Contents/node_repl"\n'
  const source = { agentId: 'codex' as const, path: '.codex/config.toml', checksum: 'baseline', content, files: [], textFiles: {} }
  const importLibraryOnly = vi.fn().mockResolvedValue(ok(undefined))
  const readSourceSnapshots = vi.fn().mockResolvedValue(ok([source]))
  const options = initializationOrganizeOptions({
    report: { agentId: 'codex', rootAvailable: true, skippedPaths: [], resources: [{ kind: 'mcp', id: 'mcp:node_repl', name: 'node_repl', origin: 'hostManaged', transport: 'stdio', description: null, sourcePath: '/home/test/.codex/config.toml', resolvedPath: '/home/test/.codex/config.toml' }] },
    selectedKinds, sharedSkillsSelected: false, resourcePolicies: builtInResourcePolicies,
    adapters: createAdapterRegistry(), sources: createResourceSourceRegistry(),
    gateway: { initializeAgeneatData: async () => ok(undefined), readSourceSnapshots, importLibraryOnly } as unknown as NativeGateway,
    onBackupCreated: vi.fn(), onCompleted: vi.fn(),
  })
  await options.onLibraryOnly!()
  expect(readSourceSnapshots).toHaveBeenCalledWith([{ agentId: 'codex', path: '.codex/config.toml' }])
  expect(importLibraryOnly).toHaveBeenCalledTimes(1)
  expect(importLibraryOnly).toHaveBeenCalledWith({ kind: 'mcp', candidate: {
    agentId: 'codex', name: 'node_repl', originalPath: '.codex/config.toml', source,
    definition: { command: '/Applications/ChatGPT.app/Contents/node_repl' }, definitionTransport: 'stdio',
  } })
})
