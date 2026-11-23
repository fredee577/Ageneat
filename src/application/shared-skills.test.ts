import { expect, it, vi } from 'vitest'
import { createSharedSkillsServices, type SharedSkillsGateway } from './shared-skills'
import { SharedSkillAdapter } from '../adapters/shared-skill-source/adapter'
import type { SharedSkillsView } from '../contracts/shared-skills'
import type { ProjectInput, ProjectSnapshot } from '../contracts/project-write'

const rules = new SharedSkillAdapter().rules
const view: SharedSkillsView = { path: '/home/.agents/skills', directoryExists: true, library: [], modifiedIds: [], selection: [], inspection: { lock: null, files: [], resources: [] }, rows: [
  { kind: 'skill', resourceId: 'skill/demo', name: 'demo', path: '.agents/skills/demo', expectedHash: 'link', contentHash: 'body', action: 'retain', managed: false, symlink: true, status: 'notInLibrary' },
  { kind: 'skill', resourceId: 'skill/modified', name: 'modified', path: '.agents/skills/modified', expectedHash: 'changed', contentHash: 'changed', action: 'retain', managed: false, symlink: false, status: 'modified' },
] }
function fixture() {
  const prepare = vi.fn(async (input: ProjectInput) => ({ ok: true as const, value: { input, projectId: 'agentsSharedSkills', lock: null, lockHash: null, files: view.rows.map(r => ({ path: r.path, bytes: null, hash: r.expectedHash, contentHash: r.contentHash, directory: true })), resources: input.resources.map(r => ({ resourceId: r.resourceId, kind: 'skill', files: [{ path: `.ageneat/library/skills/${r.resourceId.slice(6)}`, bytes: null, hash: 'body', directory: true }] })) } satisfies ProjectSnapshot }))
  const gateway = { prepareSharedSkills: prepare } as unknown as SharedSkillsGateway
  return { prepare, services: createSharedSkillsServices(gateway, rules, async () => ({ ok: true, value: undefined })) }
}
it('未入库链接复制入库并改指向 Library；未纳管差异保留但不纳管', async () => {
  const { services, prepare } = fixture()
  const result = await services.prepare(view, ['skill/demo', 'skill/modified'], { 'skill/demo': 'copy' })
  expect(prepare.mock.calls[0][0]).toMatchObject({ agentId: 'agentsSharedSkills', resources: [{ resourceId: 'skill/demo' }], skillModes: { 'skill/demo': 'symlink' } })
  expect(result.ok && result.value.skills).toEqual([{ path: '.agents/skills/demo', resourceId: 'skill/demo', replace: true, mode: 'symlink' }])
  expect(result.ok && result.value.conflicts).toEqual([])
})
it('移除只生成共享路径操作，新选择使用指定写入方式', async () => {
  const { services, prepare } = fixture()
  const result = await services.prepare(view, [], {})
  expect(prepare.mock.calls[0][0].existingResources?.map(r => r.action)).toEqual(['remove', 'remove'])
  expect(result.ok && result.value.skills.every(r => r.path.startsWith('.agents/skills/') && r.resourceId === null)).toBe(true)
})
it('Project 与共享模块使用同一 Existing 判定，内容相同仍区分链接目标', () => {
  const rows = rules.inspect({ lock: null, libraryLinkedSkills: [], files: [{ path: '.agents/skills/demo', hash: 'link', contentHash: 'same', target: 'external/demo', directory: true, bytes: null }], resources: [{ resourceId: 'skill/demo', kind: 'skill', files: [{ path: '.ageneat/library/skills/demo', hash: 'same', bytes: null, directory: true }] }] })
  expect(rows[0]).toMatchObject({ status: 'existing', symlink: true, linkedToLibrary: false })
})
it('读取失败不伪装为空列表，且不触发自动入库', async () => {
  const failure = { ok: false as const, error: { code: 'operationFailed' as const, params: { reason: 'readFailed' } } }
  const gateway = { readSharedSkills: async () => failure, readLibrary: async () => ({ ok: true, value: { resources: [] } }) } as unknown as SharedSkillsGateway
  expect(await createSharedSkillsServices(gateway, rules, async () => ({ ok: true, value: undefined })).load()).toEqual(failure)
})

it('轻量发现不读取 Library Catalog 或完整资源，执行只转交已确认链接', async () => {
  const discoverSharedSkills = vi.fn(async () => ({ ok: true as const, value: { names: ['demo'], newNames: ['demo'] } }))
  const readLibrary = vi.fn()
  const readSharedSkills = vi.fn()
  const inspectSharedSkillLinks = vi.fn(async () => ({ ok: true as const, value: [] }))
  const applySharedSkills = vi.fn(async () => ({ ok: true as const, value: { projectId: 'agentsSharedSkills', path: '/home' } }))
  const services = createSharedSkillsServices({ discoverSharedSkills, inspectSharedSkillLinks, applySharedSkills, readLibrary, readSharedSkills } as unknown as SharedSkillsGateway, rules, async () => ({ ok: true, value: undefined }))
  expect(await services.discover()).toEqual({ ok: true, value: { names: ['demo'], newNames: ['demo'] } })
  expect(readLibrary).not.toHaveBeenCalled()
  expect(readSharedSkills).not.toHaveBeenCalled()
  const plan = {} as import('../contracts/project-write').ProjectPlan
  const links = [{ path: '.claude/skills/demo' }] as import('../contracts/shared-skills').SharedSkillLinkedRemoval[]
  await services.inspectLinks(plan)
  expect(applySharedSkills).not.toHaveBeenCalled()
  await services.apply(plan, links)
  expect(applySharedSkills).toHaveBeenCalledExactlyOnceWith(plan, links)
})

it('Shared 显式选择 Library 可替换差异资源，与 Project 使用相同草稿边界', async () => {
  const { services, prepare } = fixture()
  await services.prepare(view, ['skill/demo', 'skill/modified'], { 'skill/modified': 'copy' }, { 'skill/modified': 'library' })
  expect(prepare.mock.calls[0][0].resources).toEqual([{ resourceId: 'skill/demo' }, { resourceId: 'skill/modified' }])
  expect(prepare.mock.calls[0][0].existingResources?.[1].action).toBe('library')
})

it('Shared 预检异常与 Project 同样返回错误，不能作为成功计划', async () => {
  const { prepare } = fixture()
  const services = createSharedSkillsServices({ prepareSharedSkills: prepare } as unknown as SharedSkillsGateway, { ...rules, plan: () => { throw Error('invalid') } }, async () => ({ ok: true, value: undefined }))
  expect(await services.prepare(view, [], {})).toEqual({ ok: false, error: { code: 'operationFailed', params: { reason: 'invalidFile' } } })
})

it('共享 Lock 的实体缺失时保留选择，已纳管链接可切换 copy', async () => {
  const library = [{ id: 'skill/demo', kind: 'skill' as const, name: 'demo', path: 'library/demo', description: '', tags: [], estimatedTokens: 0 }]
  const lock = { schemaVersion: '1.0', projectId: 'agentsSharedSkills', agentId: 'agentsSharedSkills' as const, updatedAt: '', resources: [{ resourceId: 'skill/demo' }], outputs: [{ path: '.agents/skills/demo', hash: null, mode: 'symlink' as const, target: 'library/demo', ownedKeys: [] }] }
  const prepare = vi.fn(async (input: ProjectInput) => ({ ok: true as const, value: { input, projectId: 'agentsSharedSkills', lock, lockHash: 'lock', files: [{ path: '.agents/skills/demo', hash: null, bytes: null, directory: true }], resources: [{ resourceId: 'skill/demo', kind: 'skill', files: [{ path: 'library/demo', hash: 'body', bytes: null, directory: true }] }] } }))
  const services = createSharedSkillsServices({ readSharedSkills: async () => ({ ok: true, value: { path: '/home/.agents/skills', directoryExists: true, inspection: { lock, files: [], resources: [] } } }), readLibrary: async () => ({ ok: true, value: { resources: library, unavailableCount: 0 } }), prepareSharedSkills: prepare } as unknown as SharedSkillsGateway, rules, async () => ({ ok: true, value: undefined }))
  const loaded = await services.load()
  expect(loaded.ok).toBe(true)
  if (!loaded.ok) return
  expect(loaded.value.rows).toEqual([])
  expect(loaded.value.selection).toMatchObject([{ id: 'skill/demo', skillMode: 'symlink' }])
  const result = await services.prepare(loaded.value, ['skill/demo'], { 'skill/demo': 'copy' })
  expect(result.ok && result.value.skills).toEqual([{ resourceId: 'skill/demo', path: '.agents/skills/demo', replace: true, mode: 'copy' }])
  expect(prepare.mock.calls[0][0].removedResources).toEqual([])
})

it('Existing 软链接取消勾选后生成 Copy 纳管计划', async () => {
  const { services, prepare } = fixture()
  const existingView = { ...view, rows: [{ ...view.rows[0], status: 'existing' as const }] }
  const result = await services.prepare(existingView, ['skill/demo'], { 'skill/demo': 'copy' })
  expect(prepare.mock.calls[0][0]).toMatchObject({ resources: [{ resourceId: 'skill/demo' }], skillModes: { 'skill/demo': 'copy' } })
  expect(result.ok && result.value.skills).toEqual([{ path: '.agents/skills/demo', resourceId: 'skill/demo', replace: true, mode: 'copy' }])
})


it('共享目录定位保留具体错误，不压缩为布尔结果 / preserves reveal errors', async () => {
  const failure = { ok: false as const, error: { code: 'pathOutOfBounds' as const, params: { path: '/home/.agents/skills' } } }
  const reveal = vi.fn(async () => failure)
  const services = createSharedSkillsServices({} as SharedSkillsGateway, rules, reveal)
  expect(await services.reveal('/home/.agents/skills')).toEqual(failure)
  expect(reveal).toHaveBeenCalledWith('/home/.agents/skills')
})

it('Shared 展示使用独立发现，进入编辑才读取完整快照', async () => {
  const readSharedSkills = vi.fn(async () => ({ ok: false as const, error: { code: 'operationFailed' as const, params: {} } }))
  const native = { id: 'skill/local', kind: 'skill' as const, name: 'local', path: '.agents/skills/local', tags: [], description: '', estimatedTokens: 0, discovery: { managed: false, status: 'notInLibrary' as const } }
  const discovery = { withMetrics: async (_path: string, _agent: string, rows: import('../contracts/library').LibraryResource[]) => rows, load: async () => ({ ok: true as const, value: [native] }), ownership: async () => ({ ok: true as const, value: { skillDirectory: '/home/.agents/skills', directoryExists: true, lock: null } }) } as unknown as import('./resource-discovery').ResourceDiscovery
  const services = createSharedSkillsServices({ readSharedSkills, readLibrary: async () => ({ ok: true, value: { resources: [], unavailableCount: 0 } }) } as unknown as SharedSkillsGateway, {} as import('../contracts/shared-skills').SharedSkillRules, async () => ({ ok: true, value: undefined }), discovery)
  const result = await services.loadOverview!()
  expect(result.ok && result.value.selection).toEqual([native])
  expect(readSharedSkills).not.toHaveBeenCalled()
  expect(await services.discover()).toEqual({ ok: true, value: { names: ['local'], newNames: ['local'] } })
  await services.load()
  expect(readSharedSkills).toHaveBeenCalledOnce()
})

it('自动恢复合并并发请求，无未完成操作时不执行恢复', async () => {
  const pendingSharedSkills = vi.fn(async () => ({ ok: true as const, value: null }))
  const resumeSharedSkills = vi.fn()
  const service = createSharedSkillsServices({ pendingSharedSkills, resumeSharedSkills } as unknown as SharedSkillsGateway, rules, async () => ({ ok: true, value: undefined }))
  await Promise.all([service.recover(), service.recover()])
  expect(pendingSharedSkills).toHaveBeenCalledOnce()
  expect(resumeSharedSkills).not.toHaveBeenCalled()
})
it('自动恢复明确传入自动模式，失败透传已保存原因且不循环重试', async () => {
  const cause = { code: 'preconditionFailed' as const, params: { reason: 'fileChanged', path: '.agents/skills/demo' } }
  const resumeSharedSkills = vi.fn(async () => ({ ok: false as const, error: { code: 'operationFailed' as const, params: { reason: 'automaticRecoveryFailed', cause } } }))
  const service = createSharedSkillsServices({ pendingSharedSkills: async () => ({ ok: true, value: { projectId: 'agentsSharedSkills', agentId: 'agentsSharedSkills', paths: [] } }), resumeSharedSkills } as unknown as SharedSkillsGateway, rules, async () => ({ ok: true, value: undefined }))
  expect(await service.recover()).toEqual({ ok: false, error: cause })
  expect(resumeSharedSkills).toHaveBeenCalledExactlyOnceWith(true)
  await service.resume()
  expect(resumeSharedSkills).toHaveBeenLastCalledWith()
})

it('自动恢复成功后清除共享发现缓存', async () => {
  const invalidate = vi.fn()
  const service = createSharedSkillsServices({
    pendingSharedSkills: async () => ({ ok: true, value: { projectId: 'agentsSharedSkills', agentId: 'agentsSharedSkills', paths: [] } }),
    resumeSharedSkills: async () => ({ ok: true, value: {} }),
  } as unknown as SharedSkillsGateway, rules, async () => ({ ok: true, value: undefined }), { invalidate } as unknown as import('./resource-discovery').ResourceDiscovery)
  expect(await service.recover()).toEqual({ ok: true, value: undefined })
  expect(invalidate).toHaveBeenCalledExactlyOnceWith('', 'agentsSharedSkills')
})
