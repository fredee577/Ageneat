import { expect, it, vi } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import { createProjectAutoImport, type ProjectAutoImportGateway } from './project-auto-import'
import { createProjectResourceMaintenance } from './project-resource-maintenance'
import { emptyResourcePolicies } from './resource-policy'

const flush = async () => { for (let index = 0; index < 50; index++) await Promise.resolve() }
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { resolve, promise }
}
function setup(names = ['first', 'second']) {
  const gateway: ProjectAutoImportGateway = {
    scan: vi.fn(async () => ({ ok: true as const, value: { skills: names.map(name => ({ name, path: `.claude/skills/${name}` })), files: [], issues: [] } })),
    readLibrary: vi.fn(async () => ({ ok: true as const, value: { resources: [], unavailableCount: 0 } })),
    importResource: vi.fn(async () => ({ ok: true as const, value: true })),
  }
  const importer = createProjectAutoImport(createAdapterRegistry(), gateway, emptyResourcePolicies)
  const manager = { run: vi.fn(async () => ({ ok: true as const, value: 2 })) }
  const settings = { autoImport: true, autoManage: true }
  const service = createProjectResourceMaintenance(importer, manager, () => settings)
  return { gateway, importer, manager, settings, service }
}

it('合并 Overview 已开始的入库，进度缓存和单项完成都不能提前触发纳管', async () => {
  const { gateway, importer, manager, service } = setup()
  const first = deferred<Awaited<ReturnType<ProjectAutoImportGateway['importResource']>>>()
  const second = deferred<Awaited<ReturnType<ProjectAutoImportGateway['importResource']>>>()
  vi.mocked(gateway.importResource).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  importer.setEnabled(true)
  importer.open('/project', 'claude', () => {})
  await flush()
  const operation = service.run('/project', 'claude')
  expect(service.run('/project', 'claude')).toBe(operation)
  await flush()
  expect(gateway.scan).toHaveBeenCalledTimes(1)
  expect(manager.run).not.toHaveBeenCalled()
  first.resolve({ ok: true, value: true })
  await flush()
  expect(gateway.importResource).toHaveBeenCalledTimes(2)
  expect(manager.run).not.toHaveBeenCalled()
  second.resolve({ ok: true, value: true })
  expect(await operation).toEqual({ ok: true, value: 2 })
  expect(manager.run).toHaveBeenCalledTimes(1)
})

it('单项入库失败后继续其余条目，整轮结束再纳管', async () => {
  const { gateway, manager, service } = setup()
  const events: string[] = []
  vi.mocked(gateway.importResource).mockImplementation(async (_path, _agent, item) => {
    events.push(item.name)
    return item.name === 'first' ? { ok: false, error: { code: 'operationFailed', params: {} } } : { ok: true, value: true }
  })
  manager.run.mockImplementation(async () => { events.push('manage'); return { ok: true, value: 1 } })
  await service.run('/project', 'claude')
  expect(events).toEqual(['first', 'second', 'manage'])
})

it('等待入库时关闭纳管，不再提交纳管', async () => {
  const { gateway, manager, settings, service } = setup(['first'])
  const write = deferred<Awaited<ReturnType<ProjectAutoImportGateway['importResource']>>>()
  vi.mocked(gateway.importResource).mockReturnValue(write.promise)
  const operation = service.run('/project', 'claude')
  await flush()
  settings.autoManage = false
  write.resolve({ ok: true, value: true })
  expect(await operation).toEqual({ ok: true, value: 0 })
  expect(manager.run).not.toHaveBeenCalled()
})

it('仅开启纳管不入库，仅开启入库仍通过原有入口执行', async () => {
  const { gateway, importer, manager, settings, service } = setup()
  settings.autoImport = false
  await service.run('/project', 'claude')
  expect(gateway.scan).not.toHaveBeenCalled()
  expect(manager.run).toHaveBeenCalledTimes(1)
  settings.autoImport = true; settings.autoManage = false
  importer.setEnabled(true)
  importer.open('/another', 'claude', () => {})
  await service.run('/another', 'claude')
  await importer.run('/another', 'claude')
  expect(gateway.importResource).toHaveBeenCalledTimes(2)
  expect(manager.run).toHaveBeenCalledTimes(1)
})

it('刷新作废入库轮次后，等待新轮次以及旧轮次在途写入结束', async () => {
  const { gateway, importer, manager, service } = setup(['first'])
  const write = deferred<Awaited<ReturnType<ProjectAutoImportGateway['importResource']>>>()
  vi.mocked(gateway.importResource).mockReturnValueOnce(write.promise)
  const operation = service.run('/project', 'claude')
  await flush()
  importer.invalidate('/project', 'claude')
  importer.open('/project', 'claude', () => {})
  await flush()
  expect(gateway.scan).toHaveBeenCalledTimes(2)
  expect(manager.run).not.toHaveBeenCalled()
  write.resolve({ ok: true, value: true })
  await operation
  expect(manager.run).toHaveBeenCalledTimes(1)
})

it('同轮 A→B→A 仅执行各项目一次，列表重载后才重新执行', async () => {
  const { gateway, manager, service } = setup([])
  await service.run('/a', 'claude')
  await service.run('/b', 'claude')
  await service.run('/a', 'claude')
  expect(gateway.scan).toHaveBeenCalledTimes(2)
  expect(manager.run).toHaveBeenCalledTimes(2)
  service.reset()
  expect(manager.run).toHaveBeenCalledTimes(2)
  await service.run('/a', 'claude')
  expect(gateway.scan).toHaveBeenCalledTimes(3)
  expect(manager.run).toHaveBeenCalledTimes(3)
})

it('同轮失败也不因切换重复执行，刷新后允许重试', async () => {
  const { manager, service } = setup([])
  manager.run.mockRejectedValueOnce(Error('failed'))
  expect((await service.run('/a', 'claude')).ok).toBe(false)
  expect((await service.run('/a', 'claude')).ok).toBe(false)
  expect(manager.run).toHaveBeenCalledTimes(1)
  service.reset()
  expect((await service.run('/a', 'claude')).ok).toBe(true)
  expect(manager.run).toHaveBeenCalledTimes(2)
})

it('旧轮入库尚未完成时刷新，只有新轮执行纳管', async () => {
  const { gateway, manager, service } = setup(['first'])
  const write = deferred<Awaited<ReturnType<ProjectAutoImportGateway['importResource']>>>()
  vi.mocked(gateway.importResource).mockReturnValueOnce(write.promise)
  const previous = service.run('/a', 'claude')
  await flush()
  service.reset()
  const next = service.run('/a', 'claude')
  await flush()
  write.resolve({ ok: true, value: true })
  expect(await previous).toEqual({ ok: true, value: 0 })
  await next
  await service.run('/a', 'claude')
  expect(manager.run).toHaveBeenCalledTimes(1)
})

it('发现、入库、改指、纳管依次执行；独立开启改指不启用纳管', async () => {
  const events: string[] = []
  const importer = { setEnabled: vi.fn(), invalidate: vi.fn(), run: vi.fn(async () => { events.push('import') }) }
  const manager = { run: vi.fn(async () => { events.push('manage'); return { ok: true as const, value: 2 } }) }
  const relinker = { run: vi.fn(async () => { events.push('relink'); return { ok: true as const, value: 3 } }) }
  const settings = { autoImport: true, autoRelink: true, autoManage: true }
  const service = createProjectResourceMaintenance(importer, manager, () => settings, async () => { events.push('discover') }, relinker)
  expect(await service.run('/p', 'claude')).toEqual({ ok: true, value: 2 })
  expect(events).toEqual(['discover', 'import', 'relink', 'manage'])
  await service.run('/p', 'claude')
  expect(relinker.run).toHaveBeenCalledOnce()
  service.reset(); events.length = 0; settings.autoManage = false; settings.autoImport = false
  expect(await service.run('/p', 'claude')).toEqual({ ok: true, value: 0 })
  expect(events).toEqual(['discover', 'import', 'relink'])
  expect(importer.setEnabled).toHaveBeenLastCalledWith(false)
})
