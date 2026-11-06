import { expect, it, vi } from 'vitest'
import { createAgentConfigurationServices, type AgentConfigurationGateway } from './agent-configuration'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { LibraryResource } from '../contracts/library'
import type { ProjectSnapshot } from '../contracts/project-write'

const resource = (id: string): LibraryResource => ({ id, kind: id.split('/')[0] as LibraryResource['kind'], name: id, description: '', path: id, tags: [], estimatedTokens: 0 })
function fixture() {
  const catalog = { resources: [resource('instruction/user'), resource('instruction/project'), resource('skill/demo'), resource('plugin/codex/demo')], unavailableCount: 0 }
  const gateway: AgentConfigurationGateway = {
    readInstructionOverview: vi.fn().mockResolvedValue({ok:true,value:[]}),
    inspectConfiguration: vi.fn().mockResolvedValue({ ok: true, value: [] }),
    ensureAgentLock: vi.fn().mockResolvedValue({ ok: true, value: { schemaVersion: '1.0', agentId: 'codex', updatedAt: '', resources: [], outputs: [] } }),
    readAgentLock: vi.fn().mockResolvedValue({ ok: true, value: null }),
    readLibrary: vi.fn().mockResolvedValue({ ok: true, value: catalog }),
    prepareAgentConfiguration: vi.fn().mockResolvedValue({ ok: false, error: { code: 'operationFailed', params: {} } }),
    applyAgentConfiguration: vi.fn(), pendingAgentConfiguration: vi.fn(), resumeAgentConfiguration: vi.fn(), savePreset: vi.fn(),
  }
  return { gateway, services: createAgentConfigurationServices('codex', createAdapterRegistry(), gateway) }
}
it('用户级允许选择所有 Library Instruction，实际写入仍使用用户目标', async () => {
  const { gateway, services } = fixture()
  const result = await services.loadResources('codex')
  expect(result.ok && result.value.resources.map(resource => resource.id)).toEqual(['instruction/user', 'instruction/project', 'skill/demo', 'plugin/codex/demo'])
  expect((await services.prepareProject({ path: '/ignored', agentId: 'codex', resources: [{ resourceId: 'instruction/project', order: 0 }] })).ok).toBe(false)
  expect(gateway.prepareAgentConfiguration).toHaveBeenCalledWith(expect.objectContaining({ agentId: 'codex', resources: [{ resourceId: 'instruction/project', order: 0 }] }))
})
it('用户入口排除 Plugin 资源引用，独立转发开关草稿', async () => {
  const { gateway, services } = fixture()
  vi.mocked(gateway.readAgentLock).mockResolvedValue({ ok: true, value: { schemaVersion: '1.0', agentId: 'codex', updatedAt: '', resources: [{ resourceId: 'plugin/codex/old' }], outputs: [] } })
  const pluginState = { path: '.codex/config.toml', expectedHash: 'baseline', changes: [{ identifier: 'demo@market', enabled: false }] }
  await services.prepareProject({ path: '/ignored', agentId: 'codex', pluginState, resources: [{ resourceId: 'skill/demo' }, { resourceId: 'plugin/codex/demo' }] })
  expect(gateway.prepareAgentConfiguration).toHaveBeenCalledWith({ agentId: 'codex', pluginState, resources: [{ resourceId: 'skill/demo' }] })
  expect(gateway.applyAgentConfiguration).not.toHaveBeenCalled()
  await services.pendingProject('/ignored')
  await services.resumeProject('/ignored')
  expect(gateway.pendingAgentConfiguration).toHaveBeenCalledWith('codex')
  expect(gateway.resumeAgentConfiguration).toHaveBeenCalledWith('codex')
})
it('用户冲突重新规划仍使用用户目标，执行失败原样返回', async () => {
  const { gateway, services } = fixture()
  const source: ProjectSnapshot = { input: { path: '/home', agentId: 'codex', resources: [{ resourceId: 'instruction/user', order: 0 }] }, projectId: 'codex', lock: null, lockHash: null,
    files: [{ path: '.codex/AGENTS.md', hash: 'old', bytes: [65], }, { path: '.codex/AGENTS.override.md', hash: null, bytes: null, }, { path: '.codex/config.toml', hash: null, bytes: null, }],
    resources: [{ resourceId: 'instruction/user', kind: 'instruction', files: [{ path: 'content.md', bytes: [66], hash: 'body', }] }],
  }
  vi.mocked(gateway.prepareAgentConfiguration).mockResolvedValue({ ok: true, value: source })
  const prepared = await services.prepareProject(source.input)
  expect(prepared.ok).toBe(true)
  if (!prepared.ok) return
  const resolved = await services.resolveProjectConflicts(prepared.value, { 'instruction:.codex/AGENTS.md': 'append' })
  expect(resolved.ok && resolved.value.writes[0].path).toBe('.codex/AGENTS.md')
  const failure = { ok: false as const, error: { code: 'operationFailed' as const, params: { path: '.codex/AGENTS.md' } } }
  vi.mocked(gateway.applyAgentConfiguration).mockResolvedValue(failure)
  if (resolved.ok) expect(await services.applyProject(resolved.value)).toEqual(failure)
})

it('概览其他资源沿用 Lock，但 Plugin 不再从 Lock 或 Library 回填', async () => {
  const { gateway, services } = fixture()
  vi.mocked(gateway.ensureAgentLock).mockResolvedValue({ ok: true, value: {
    schemaVersion: '1.0', agentId: 'codex', updatedAt: '', outputs: [],
    resources: [{ resourceId: 'skill/demo' }, { resourceId: 'instruction/user', order: 0 }, { resourceId: 'skill/missing' }, { resourceId: 'plugin/codex/demo' }],
  } })
  const result = await services.loadOverview()
  expect(result.ok && result.value.map(resource => resource.id)).toEqual(['skill/demo'])
  expect(gateway.prepareAgentConfiguration).not.toHaveBeenCalled()
  expect(gateway.applyAgentConfiguration).not.toHaveBeenCalled()
})
it('确保有效空 Lock 后概览为空，创建或读取失败原样反馈', async () => {
  const { gateway, services } = fixture()
  expect(await services.loadOverview()).toEqual({ ok: true, value: [] })
  expect(gateway.ensureAgentLock).toHaveBeenCalledWith('codex')
  expect(gateway.inspectConfiguration).not.toHaveBeenCalled()
  expect(gateway.applyAgentConfiguration).not.toHaveBeenCalled()
  expect(gateway.readLibrary).not.toHaveBeenCalled()
  const error = { code: 'operationFailed' as const, params: { path: 'agent-lock.json' } }
  vi.mocked(gateway.ensureAgentLock).mockResolvedValue({ ok: false, error })
  expect(await services.loadOverview()).toEqual({ ok: false, error })
})

it('用户级预检转发逐项 Skill 写入方式', async () => {
  const { gateway, services } = fixture()
  await services.prepareProject({ path: '/ignored', agentId: 'codex', resources: [{ resourceId: 'skill/demo' }], skillModes: { 'skill/demo': 'symlink' } })
  expect(gateway.prepareAgentConfiguration).toHaveBeenCalledWith({ agentId: 'codex', resources: [{ resourceId: 'skill/demo' }], skillModes: { 'skill/demo': 'symlink' } })
})

it('空 Lock 仍读取实际用户 Instruction，不依赖 Library',async()=>{
  const {gateway,services}=fixture()
  vi.mocked(gateway.readInstructionOverview!).mockResolvedValue({ok:true,value:[{path:'/home/.codex/AGENTS.md',name:'AGENTS.md',empty:false,estimatedTokens:42}]})
  expect(await services.loadOverview()).toMatchObject({ok:true,value:[{name:'AGENTS.md',estimatedTokens:42,instructionFile:{empty:false}}]})
  expect(gateway.readLibrary).not.toHaveBeenCalled()
})

it('Agent Edit 转交未入库原生资源，拒绝没有来源草稿的引用', async () => {
  const { gateway, services } = fixture()
  const draft = { kind: 'skill' as const, name: 'native', resourceId: 'skill/native', path: '.codex/skills/native', expectedHash: 'hash', contentHash: 'body', action: 'retain' as const }
  await services.prepareProject({ path: '/home', agentId: 'codex', resources: [{ resourceId: draft.resourceId }], existingResources: [draft] })
  expect(gateway.prepareAgentConfiguration).toHaveBeenCalledWith(expect.objectContaining({ existingResources: [draft], resources: [{ resourceId: draft.resourceId }] }))
  vi.mocked(gateway.prepareAgentConfiguration).mockClear()
  expect((await services.prepareProject({ path: '/home', agentId: 'codex', resources: [{ resourceId: 'skill/unknown' }] })).ok).toBe(false)
  expect(gateway.prepareAgentConfiguration).not.toHaveBeenCalled()
})

it('Agent Overview 默认不检测 Modified，开启及编辑器仍检查', async () => {
  const { gateway } = fixture()
  const lock = { schemaVersion: '1.0', agentId: 'codex' as const, updatedAt: '', resources: [{ resourceId: 'skill/demo' }], outputs: [{ path: '.codex/skills/demo', mode: 'copy' as const, hash: 'baseline', ownedKeys: [] }] }
  vi.mocked(gateway.ensureAgentLock).mockResolvedValue({ ok: true, value: lock })
  vi.mocked(gateway.readAgentLock).mockResolvedValue({ ok: true, value: lock })
  vi.mocked(gateway.inspectConfiguration).mockResolvedValue({ ok: true, value: [{ path: '.codex/skills/demo', directory: true, hash: 'changed', bytes: null }] })
  const registry = createAdapterRegistry()
  const off = createAgentConfigurationServices('codex', registry, gateway)
  const overview = await off.loadOverview()
  expect(overview.ok && overview.value[0].modified).toBe(false)
  expect(gateway.inspectConfiguration).not.toHaveBeenCalled()
  const on = await createAgentConfigurationServices('codex', registry, gateway, true).loadOverview()
  expect(on.ok && on.value[0].modified).toBe(true)
  const catalog = await gateway.readLibrary()
  if (!catalog.ok) throw Error('fixture')
  const editor = await off.prepareFolder('', 'codex', catalog.value)
  expect(editor.ok && editor.value?.selection[0].modified).toBe(true)
})

it('用户级无 Lock 资源时仍展示轻量发现，关闭 Modified 不读取完整资源', async () => {
  const { gateway } = fixture()
  const native = resource('skill/external')
  const discovery = { withMetrics: async (_path: string, _agent: string, rows: import('../contracts/library').LibraryResource[]) => rows, load: vi.fn(async () => ({ ok: true as const, value: [{ ...native, discovery: { managed: false, status: 'notInLibrary' as const } }] })) } as unknown as import('./resource-discovery').ResourceDiscovery
  const services = createAgentConfigurationServices('codex', createAdapterRegistry(), gateway, false, discovery)
  const result = await services.loadOverview()
  expect(result.ok && result.value.map(row => row.id)).toEqual(['skill/external'])
  expect(gateway.inspectConfiguration).not.toHaveBeenCalled()
  expect(gateway.prepareAgentConfiguration).not.toHaveBeenCalled()
})
