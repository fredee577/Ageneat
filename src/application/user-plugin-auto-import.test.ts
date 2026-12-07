import { expect, it, vi } from 'vitest'
import { createUserPluginAutoImport } from './user-plugin-auto-import'
import { emptyResourcePolicies } from './resource-policy'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway } from './ports/native-gateway'
import type { ScanReport } from '../contracts/scan-result'
import type { UserPluginOverview } from './user-plugin'
const ok = <T>(value: T) => ({ ok: true as const, value })
function fixture() {
  const known: { id: string; archivedAt?: string }[] = []
  const ignored: string[] = []
  const adapter = {
    pluginLibraryResourceId: (name: string) => `plugin/claude/${name}`,
    createResourceOrganizePreparationRequest: (report: ScanReport) => ({ plugins: report.resources.map(item => ({ identifier: item.name, name: item.name, libraryResourceId: `plugin/claude/${item.name}` })) }),
    resourceSourceReferences: () => [], resolveResourceSources: (intent: unknown) => intent,
  }
  const readSourceSnapshots = vi.fn(async () => ok([]))
  const importLibraryOnly = vi.fn(async () => ok(undefined))
  const gateway = { readLibrary: vi.fn(async () => ok({ resources: known })), readAutoImportIgnoredResources: async () => ok(ignored), readSourceSnapshots, importLibraryOnly } as unknown as NativeGateway
  const service = createUserPluginAutoImport({ get: () => adapter } as unknown as AdapterRegistry, gateway, emptyResourcePolicies)
  const report = { agentId: 'claude', resources: ['a', 'b', 'c', 'd'].map(name => ({ kind: 'plugin', name })), rootAvailable: true, skippedPaths: [] } as unknown as ScanReport
  const overview = { plugins: ['a', 'b', 'c', 'd'].map(identifier => ({ identifier, hash: 'snapshot', enabled: false, validation: { passed: true } })), issues: [], incomplete: false } as unknown as UserPluginOverview
  service.setEnabled(true)
  return { service, report, overview, known, ignored, readSourceSnapshots, importLibraryOnly }
}
it('只对配置中的 New 深度校验，已有、归档、忽略、未配置插件跳过；禁用插件仍可入库', async () => {
  const f = fixture()
  f.known.push({ id: 'plugin/claude/a' }, { id: 'plugin/claude/b', archivedAt: 'now' })
  f.ignored.push('plugin/claude/c')
  f.report.resources.push({ kind: 'plugin', name: 'unconfigured' } as never)
  await f.service.discover(f.report, f.overview)
  expect(f.readSourceSnapshots).toHaveBeenCalledTimes(1)
  expect(f.importLibraryOnly).toHaveBeenCalledWith({ kind: 'plugin', candidate: expect.objectContaining({ identifier: 'd', tags: [] }) })
})
it('页面退出继续入库，回来恢复进度；重复发现不重复校验或写入', async () => {
  const f = fixture()
  let release!: () => void
  f.importLibraryOnly.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(ok(undefined)) }))
  const listener = vi.fn()
  const unsubscribe = f.service.subscribe('claude', listener)
  const task = f.service.discover(f.report, f.overview)
  await vi.waitFor(() => expect(f.importLibraryOnly).toHaveBeenCalledTimes(1))
  unsubscribe()
  expect(listener.mock.lastCall?.[0]).toEqual({ a: 'importing' })
  release()
  await task
  const restored = vi.fn()
  f.service.subscribe('claude', restored)()
  expect(restored.mock.lastCall?.[0]).toEqual({ a: 'added', b: 'added', c: 'added', d: 'added' })
  await f.service.discover(f.report, f.overview)
  expect(f.importLibraryOnly).toHaveBeenCalledTimes(4)
})
it('单项失败不中断后续，重复进入不自动重试失败项，配置变更后可以重试', async () => {
  const f = fixture()
  f.readSourceSnapshots.mockRejectedValueOnce(Error('unsafe source'))
  await f.service.discover(f.report, f.overview)
  await f.service.discover(f.report, f.overview)
  expect(f.readSourceSnapshots).toHaveBeenCalledTimes(4)
  expect(f.importLibraryOnly).toHaveBeenCalledTimes(3)
  const restored = vi.fn()
  f.service.subscribe('claude', restored)()
  expect(restored.mock.lastCall?.[0].a).toBe('failed')
  await f.service.discover(f.report, { ...f.overview, plugins: f.overview.plugins.map(item => ({ ...item, hash: 'changed' })) })
  expect(f.readSourceSnapshots).toHaveBeenCalledTimes(8)
})
it('关闭自动导入后不启动后续项目，只读插件不自动入库', async () => {
  const f = fixture()
  f.overview.plugins[0].readOnly = true
  f.importLibraryOnly.mockImplementationOnce(async () => { f.service.setEnabled(false); return ok(undefined) })
  await f.service.discover(f.report, f.overview)
  expect(f.importLibraryOnly).toHaveBeenCalledTimes(1)
  expect(f.importLibraryOnly).toHaveBeenCalledWith({ kind: 'plugin', candidate: expect.objectContaining({ identifier: 'b' }) })
})

it('关闭开关不入库，重新开启处理已发现结果；手动刷新允许重试', async () => {
  const f = fixture()
  f.service.setEnabled(false)
  await f.service.discover(f.report, f.overview)
  expect(f.readSourceSnapshots).not.toHaveBeenCalled()
  f.readSourceSnapshots.mockRejectedValueOnce(Error('temporary failure'))
  f.service.setEnabled(true)
  await f.service.discover(f.report, f.overview)
  expect(f.importLibraryOnly).toHaveBeenCalledTimes(3)
  f.service.reset()
  await f.service.discover(f.report, f.overview)
  expect(f.importLibraryOnly).toHaveBeenCalledTimes(7)
})
