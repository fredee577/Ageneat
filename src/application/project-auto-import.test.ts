import { describe, expect, it, vi } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import { createProjectAutoImport, type ProjectAutoImportGateway } from './project-auto-import'
import { emptyResourcePolicies } from './resource-policy'
import type { AutoImportView } from '../contracts/project-auto-import'
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
function setup() {
  const gateway: ProjectAutoImportGateway = {
    scan: vi.fn(async () => ({ ok: true as const, value: { skills: [{ name: 'demo', path: '.claude/skills/demo' }], files: [], issues: [] } })),
    readLibrary: vi.fn(async () => ({ ok: true as const, value: { resources: [], unavailableCount: 0 } })),
    importResource: vi.fn(async () => ({ ok: true as const, value: true })),
  }
  const service = createProjectAutoImport(createAdapterRegistry(), gateway, emptyResourcePolicies)
  return { service, gateway }
}
describe('项目自动入库', () => {
  it('默认关闭；开启后同轮只发现一次，重开恢复成功状态，刷新重新发现', async () => {
    const { service, gateway } = setup()
    service.open('/p', 'claude', () => {})
    await flush(); expect(gateway.scan).not.toHaveBeenCalled()
    service.setEnabled(true)
    const statuses: unknown[] = []
    const close = service.open('/p', 'claude', view => statuses.push(view.rows[0]?.status))
    await flush(); expect(statuses).toContain('notInLibrary'); expect(statuses).toContain('importing'); expect(statuses.at(-1)).toBe('added')
    close()
    let view: AutoImportView | undefined
    service.open('/p', 'claude', value => { view = value }); await flush()
    expect(view?.rows[0].status).toBe('added'); expect(gateway.scan).toHaveBeenCalledTimes(1)
    service.invalidate(); service.open('/p', 'claude', () => {}); await flush()
    expect(gateway.scan).toHaveBeenCalledTimes(2)
  })
  it('跨项目共享正在执行的入库；关闭后不启动剩余项目条目', async () => {
    const { service, gateway } = setup()
    let complete!: (result: { ok: true; value: boolean }) => void
    vi.mocked(gateway.importResource).mockImplementation(() => new Promise(resolve => { complete = resolve }))
    service.setEnabled(true)
    service.open('/one', 'claude', () => {}); service.open('/two', 'claude', () => {})
    await flush(); expect(gateway.importResource).toHaveBeenCalledTimes(1)
    service.setEnabled(false); complete({ ok: true, value: true }); await flush()
    service.open('/three', 'claude', () => {}); await flush(); expect(gateway.scan).toHaveBeenCalledTimes(2)
  })
  it('单项失败不重试，刷新前保留原因；其他条目继续', async () => {
    const { service, gateway } = setup()
    vi.mocked(gateway.scan).mockResolvedValue({ ok: true, value: { skills: ['bad', 'good'].map(name => ({ name, path: `.claude/skills/${name}` })), files: [], issues: [] } })
    vi.mocked(gateway.importResource).mockResolvedValueOnce({ ok: false, error: { code: 'preconditionFailed', params: { reason: 'resourceConflict' } } }).mockResolvedValue({ ok: true, value: true })
    let view: AutoImportView | undefined
    service.setEnabled(true); service.open('/p', 'claude', result => { view = result }); await flush()
    expect(view?.rows.map(row => row.status)).toEqual(['failed', 'added']); expect(view?.rows[0].error).toBe('resourceConflict')
    service.open('/p', 'claude', () => {}); await flush(); expect(gateway.importResource).toHaveBeenCalledTimes(2)
  })
  it('Library 读取失败不标记未入库；空结果不提示；已有项不导入', async () => {
    const { service, gateway } = setup()
    service.setEnabled(true)
    vi.mocked(gateway.readLibrary).mockResolvedValue({ ok: false, error: { code: 'operationFailed', params: { reason: 'readFailed' } } })
    let view: AutoImportView | undefined
    service.open('/bad', 'claude', result => { view = result }); await flush()
    expect(view?.issues[0].kind).toBe('library'); expect(view?.rows).toEqual([]); expect(gateway.importResource).not.toHaveBeenCalled()
    vi.mocked(gateway.readLibrary).mockResolvedValue({ ok: true, value: { resources: [], unavailableCount: 0 } })
    vi.mocked(gateway.scan).mockResolvedValue({ ok: true, value: { skills: [], files: [], issues: [] } })
    service.open('/empty', 'claude', result => { view = result }); await flush(); expect(view).toEqual({ rows: [], issues: [] })
  })
  it('刷新作废旧发现结果，不启动旧轮次写入', async () => {
    const { service, gateway } = setup()
    let complete!: (result: Awaited<ReturnType<ProjectAutoImportGateway['scan']>>) => void
    vi.mocked(gateway.scan).mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
    service.setEnabled(true); service.open('/p', 'claude', () => {}); service.invalidate()
    complete({ ok: true, value: { skills: [{ name: 'stale', path: '.claude/skills/stale' }], files: [], issues: [] } }); await flush()
    expect(gateway.importResource).not.toHaveBeenCalled()
  })
})

it('已入库资源不比较内容、不再次写入；Protected 不进入自动收录', async () => {
  const { service, gateway } = setup()
  vi.mocked(gateway.readLibrary).mockResolvedValue({ ok: true, value: { resources: [{ id: 'skill/demo', kind: 'skill', name: 'demo', description: '', path: '/library/demo', tags: [], estimatedTokens: 0 }], unavailableCount: 0 } })
  let view: AutoImportView | undefined
  service.setEnabled(true); service.open('/p', 'claude', result => { view = result }); await flush()
  expect(view?.rows[0].status).toBeUndefined(); expect(gateway.importResource).not.toHaveBeenCalled()
  const protectedService = createProjectAutoImport(createAdapterRegistry(), gateway, { ...emptyResourcePolicies, builtIn: { ...emptyResourcePolicies.builtIn, topRules: [{ agentId: 'claude', kind: 'skill', resourceId: 'skill:demo', scan: true, import: true, access: 'readOnly' }] } })
  protectedService.setEnabled(true); protectedService.open('/p', 'claude', result => { view = result }); await flush()
  expect(view?.rows).toHaveLength(1)
})

it('设置页开启后立即发现最近打开项目，无需等待 Overview 再次挂载', async () => {
  const { service, gateway } = setup()
  const close = service.open('/selected', 'claude', () => {})
  close(); await flush(); expect(gateway.scan).not.toHaveBeenCalled()
  service.setEnabled(true); await flush()
  expect(gateway.scan).toHaveBeenCalledWith(expect.objectContaining({ path: '/selected', agentId: 'claude' }))
  expect(gateway.importResource).toHaveBeenCalledTimes(1)
})

it('用户与共享入口受同一开关控制，路径由规则提供，开启时恢复所有订阅', async () => {
  const { SharedSkillAdapter } = await import('../adapters/shared-skill-source/adapter')
  const { gateway } = setup()
  const registry = createAdapterRegistry()
  const service = createProjectAutoImport(registry, gateway, emptyResourcePolicies, agent => {
    if (agent === 'agentsSharedSkills') return new SharedSkillAdapter().autoImportRules
    const adapter = registry.get(agent)!
    return { paths: adapter.userImportPaths!, discover: scan => adapter.discoverProjectImports!(scan) }
  }, 'user')
  service.open('', 'claude', () => {})
  service.open('', 'agentsSharedSkills', () => {})
  await flush()
  expect(gateway.scan).not.toHaveBeenCalled()
  service.setEnabled(true)
  await flush()
  expect(gateway.scan).toHaveBeenCalledWith({ path: '', agentId: 'claude', skillRoot: '.claude/skills', mcpPaths: ['.claude.json'] })
  expect(gateway.scan).toHaveBeenCalledWith({ path: '', agentId: 'agentsSharedSkills', skillRoot: '.agents/skills', mcpPaths: [] })
  service.invalidate('', 'agentsSharedSkills')
  service.open('', 'claude', () => {})
  service.open('', 'agentsSharedSkills', () => {})
  await flush()
  expect(gateway.scan).toHaveBeenCalledTimes(3)
  service.setEnabled(false)
  service.open('', 'codex', () => {})
  await flush()
  expect(gateway.scan).toHaveBeenCalledTimes(3)
})

it('忽略精确资源 ID，不触发入库；清除记录并刷新后恢复', async () => {
  const { service, gateway } = setup()
  gateway.readAutoImportIgnoredResources = vi.fn(async () => ({ ok: true as const, value: ['skill/demo', 'plugin/codex/demo'] }))
  service.setEnabled(true)
  await service.run('/p', 'claude')
  expect(gateway.importResource).not.toHaveBeenCalled()
  vi.mocked(gateway.readAutoImportIgnoredResources).mockResolvedValue({ ok: true, value: ['mcp/demo'] })
  service.invalidate()
  await service.run('/p', 'claude')
  expect(gateway.importResource).toHaveBeenCalledOnce()
})


it.each(['project', 'user'] as const)('%s 导入离开后继续整批，重返恢复进度且不会重复扫描写入', async scope => {
  const { gateway } = setup()
  const service = createProjectAutoImport(createAdapterRegistry(), gateway, emptyResourcePolicies, undefined, scope)
  vi.mocked(gateway.scan).mockResolvedValue({ ok: true, value: { skills: ['first', 'second'].map(name => ({ name, path: `.claude/skills/${name}` })), files: [], issues: [] } })
  let finish!: (result: { ok: true; value: boolean }) => void
  vi.mocked(gateway.importResource).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const path = scope === 'project' ? '/project' : ''
  const oldListener = vi.fn()
  service.setEnabled(true)
  const leave = service.open(path, 'claude', oldListener)
  await flush()
  const beforeLeave = oldListener.mock.calls.at(-1)![0] as AutoImportView
  expect(beforeLeave.rows.map(row => row.status)).toEqual(['importing', 'notInLibrary'])
  leave()
  const oldCalls = oldListener.mock.calls.length
  let restored!: AutoImportView
  const leaveAgain = service.open(path, 'claude', value => { restored = value })
  expect(restored.rows[0].status).toBe('importing')
  leaveAgain()
  finish({ ok: true, value: true })
  await flush()
  expect(gateway.importResource).toHaveBeenCalledTimes(2)
  expect(oldListener).toHaveBeenCalledTimes(oldCalls)
  expect(beforeLeave.rows[0].status).toBe('importing')
  service.open(path, 'claude', value => { restored = value })
  await service.run(path, 'claude')
  expect(restored.rows.map(row => row.status)).toEqual(['added', 'added'])
  expect(gateway.scan).toHaveBeenCalledTimes(1)
  expect(gateway.importResource).toHaveBeenCalledTimes(2)
})
