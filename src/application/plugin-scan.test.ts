import { expect, it, vi } from 'vitest'
import { createPluginScanServices } from './plugin-scan'
import type { AgentId } from '../domain/agent'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway } from './ports/native-gateway'
import type { LibraryResource } from '../contracts/library'
import type { ScanReport } from '../contracts/scan-result'
import { emptyResourcePolicies } from './resource-policy'
import { scanUserResourceStage } from './resource-scan'
vi.mock('./resource-scan', () => ({ scanUserResourceStage: vi.fn() }))
const ok = <T>(value: T) => ({ ok: true as const, value })
function fixture() {
  const resources: LibraryResource[] = []
  const candidate = (agentId: AgentId, name: string) => ({ agentId, name, identifier: `${name}@market`, libraryResourceId: `plugin/${agentId}/${name}`, originalPath: `plugins/${name}`, settingsPath: 'settings.json', source: {}, settings: {}, manifest: {}, catalog: {}, nativeEnabled: true })
  const adapter = {
    pluginConfigurationPath: 'settings.json',
    pluginLibraryResourceId: (name: string) => `plugin/claude/${name}`,
    createResourceOrganizePreparationRequest: (report: ScanReport) => ({ mcps: [], plugins: report.resources.map(resource => candidate(report.agentId, resource.name)) }),
    resourceSourceReferences: () => [],
    resolveResourceSources: (intent: unknown) => intent,
  }
  const registry = { get: (agentId: AgentId) => ({ ...adapter, pluginLibraryResourceId: (name: string) => `plugin/${agentId}/${name}` }) } as unknown as AdapterRegistry
  const readSourceSnapshots = vi.fn(async () => ok([]))
  const importLibraryOnly = vi.fn(async (request: { candidate: ReturnType<typeof candidate> }) => {
    resources.push({ id: request.candidate.libraryResourceId, kind: 'plugin', name: request.candidate.name, path: '/library', tags: [] } as unknown as LibraryResource)
    return ok(undefined)
  })
  const saveLibraryTags = vi.fn(async () => ok(['test']))
  const gateway = { readLibrary: async () => ok({ resources }), readSourceSnapshots, importLibraryOnly, saveLibraryTags } as unknown as NativeGateway
  vi.mocked(scanUserResourceStage).mockReset().mockImplementation(async agentId => ok({ agentId, rootAvailable: true, skippedPaths: [], resources: ['new', 'existing', 'archived', 'readonly'].map(name => ({ kind: 'plugin', name, id: name, sourcePath: `/plugins/${name}`, resolvedPath: `/plugins/${name}`, description: name, agentCount: 0, enabled: true, hookFileCount: 0, marketplace: 'market', mcpCount: 0, scope: 'user', skillCount: 0, version: null })) } as ScanReport))
  const policies = { ...emptyResourcePolicies, builtIn: { ...emptyResourcePolicies.builtIn, topRules: [{ agentId: 'claude' as const, kind: 'plugin' as const, resourceId: 'plugin:readonly@market', access: 'readOnly' as const, scan: true, import: true }] } }
  const service = createPluginScanServices(registry, gateway, policies)
  return { gateway, resources, service, importLibraryOnly, saveLibraryTags, readSourceSnapshots }
}
it('完整身份匹配区分 Agent，归档不重复导入，默认只选中 New（包括只读）', async () => {
  const f = fixture()
  f.resources.push(...['existing', 'archived'].map(name => ({ id: `plugin/claude/${name}`, tags: [], archivedAt: name === 'archived' ? 'now' : undefined } as unknown as LibraryResource)))
  const result = await f.service.scan(['claude', 'codex'])
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.value.rows).toHaveLength(8)
  expect(result.value.rows.filter(row => row.selected)).toHaveLength(6)
  expect(result.value.rows.find(row => row.id === 'plugin/claude/archived')?.status).toBe('archived')
  expect(result.value.rows.find(row => row.id === 'plugin/claude/readonly')?.readOnly).toBe(true)
  expect(f.importLibraryOnly).not.toHaveBeenCalled()
  expect(f.readSourceSnapshots).not.toHaveBeenCalled()
  expect(scanUserResourceStage).toHaveBeenCalledWith('claude', 'plugin', expect.anything(), expect.anything(), 'discovery')
})
it('单项失败保留选择，后续继续入库；重试成功后取消勾选', async () => {
  const f = fixture(), result = await f.service.scan(['claude'])
  if (!result.ok) throw Error('scan failed')
  f.importLibraryOnly.mockResolvedValueOnce({ ok: false, error: { code: 'operationFailed', params: {} } } as never)
  const updates: typeof result.value.rows = []
  await f.service.importSelected(result.value.rows.slice(0, 2), row => updates.push(row))
  expect(updates.map(row => row.status)).toEqual(['failed', 'imported'])
  expect(updates[0].selected).toBe(true)
  await f.service.importSelected([updates[0]], row => updates.push(row))
  expect(updates.at(-1)?.status).toBe('imported')
  expect(updates.at(-1)?.selected).toBe(false)
})
it('入库前刷新来源和 Library，外部新增归档不覆盖；标签随资源一次入库', async () => {
  const f = fixture(), result = await f.service.scan(['claude'])
  if (!result.ok) throw Error('scan failed')
  const [first, second] = result.value.rows
  f.resources.push({ id: first.id, archivedAt: 'now', tags: [] } as unknown as LibraryResource)
  const updates: typeof result.value.rows = []
  const before = f.readSourceSnapshots.mock.calls.length
  await f.service.importSelected([first, { ...second, tags: ['test'] }], row => updates.push(row))
  expect(updates.map(row => row.status)).toEqual(['archived', 'imported'])
  expect(updates[1].error).toBeUndefined()
  expect(updates[1].tags).toEqual(['claude', 'test'])
  expect(f.importLibraryOnly).toHaveBeenCalledWith(expect.objectContaining({ candidate: expect.objectContaining({ tags: ['test'] }) }))
  expect(f.saveLibraryTags).not.toHaveBeenCalled()
  expect(f.importLibraryOnly).toHaveBeenCalledTimes(1)
  expect(f.readSourceSnapshots).toHaveBeenCalledTimes(before + 1)
})
it('单个 Agent 扫描失败不影响其他范围', async () => {
  const f = fixture()
  vi.mocked(scanUserResourceStage).mockResolvedValueOnce({ ok: false, error: { code: 'scanFailed', params: {} }, phase: 'nativeScan' })
  const result = await f.service.scan(['claude', 'codex'])
  if (!result.ok) throw Error('scan failed')
  expect(result.value.failures).toHaveLength(1)
  expect(result.value.rows.every(row => row.agentId === 'codex')).toBe(true)
})
it('取消入库等待当前写入完成，不再开始下一项', async () => {
  const f = fixture(), result = await f.service.scan(['claude'])
  if (!result.ok) throw Error('scan failed')
  f.importLibraryOnly.mockImplementationOnce(async () => { f.service.cancel?.(); return ok(undefined) })
  const updates: typeof result.value.rows = []
  await f.service.importSelected(result.value.rows, row => updates.push(row))
  expect(f.importLibraryOnly).toHaveBeenCalledTimes(1)
  expect(updates[0].status).toBe('imported')
})

it('扫描复用当前结果标记失效 Library 插件，不选择也不入库', async () => {
  const f = fixture()
  f.resources.push({ id: 'plugin/claude/gone', kind: 'plugin', name: 'gone', description: '', path: '/library/gone', tags: [] } as unknown as LibraryResource)
  f.gateway.readPluginSource = vi.fn(async () => ok({ agentId: 'claude' as const, identifier: 'gone@market', directoryMissing: true }))
  const result = await f.service.scan(['claude'])
  if (!result.ok) throw Error('scan failed')
  const row = result.value.rows.find(row => row.name === 'gone')!
  expect(row).toMatchObject({ status: 'invalid', selected: false })
  await f.service.importSelected([{ ...row, selected: true }], vi.fn())
  expect(f.importLibraryOnly).not.toHaveBeenCalled()
  expect(scanUserResourceStage).toHaveBeenCalledTimes(1)
})
it('扫描失败不会把 Library 插件标为失效', async () => {
  const f = fixture()
  f.resources.push({ id: 'plugin/claude/gone', kind: 'plugin', tags: [] } as unknown as LibraryResource)
  vi.mocked(scanUserResourceStage).mockResolvedValue({ ok: false, error: { code: 'scanFailed', params: {} }, phase: 'nativeScan' })
  const result = await f.service.scan(['claude'])
  expect(result.ok && result.value.rows).toEqual([])
})

it('列表不生成来源快照；入库前来源校验失败时不写入', async () => {
  const f = fixture()
  const result = await f.service.scan(['claude'])
  if (!result.ok) throw Error('scan failed')
  expect(f.readSourceSnapshots).not.toHaveBeenCalled()
  f.readSourceSnapshots.mockResolvedValueOnce({ ok: false, error: { code: 'preconditionFailed', params: {} } } as never)
  const updates: typeof result.value.rows = []
  await f.service.importSelected(result.value.rows.slice(0, 1), row => updates.push(row))
  expect(f.readSourceSnapshots).toHaveBeenCalledTimes(1)
  expect(f.importLibraryOnly).not.toHaveBeenCalled()
  expect(updates[0].status).toBe('failed')
})
