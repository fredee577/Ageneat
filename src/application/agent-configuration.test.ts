import { expect, it, vi } from 'vitest'
import { createAgentConfigurationServices, type AgentConfigurationGateway } from './agent-configuration'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { LibraryResource } from '../contracts/library'
import type { AgentConfig } from '../contracts/agent-config'
import type { ProjectSnapshot } from '../contracts/project-write'

const resource = (id: string, scope?: 'user' | 'project'): LibraryResource => ({ id, kind: id.split('/')[0] as LibraryResource['kind'], name: id, description: '', path: id, tags: [], estimatedTokens: 0, scope })
function fixture() {
  const catalog = { resources: [resource('instruction/user', 'user'), resource('instruction/project', 'project'), resource('skill/demo'), resource('plugin/codex/demo')], unavailableCount: 0 }
  const gateway: AgentConfigurationGateway = {
    inspectConfiguration: vi.fn().mockResolvedValue({ ok: true, value: [] }),
    readAgentLock: vi.fn().mockResolvedValue({ ok: true, value: null }),
    readLibrary: vi.fn().mockResolvedValue({ ok: true, value: catalog }),
    prepareAgentConfiguration: vi.fn().mockResolvedValue({ ok: false, error: { code: 'operationFailed', params: {} } }),
    applyAgentConfiguration: vi.fn(), pendingAgentConfiguration: vi.fn(), resumeAgentConfiguration: vi.fn(), savePreset: vi.fn(),
  }
  const config: AgentConfig = { schemaVersion: 1, agents: { codex: { info: { name: 'Codex', logo: '', editions: ['cli'] }, resourceAccess: { plugin: { availability: 'hidden' } } } } }
  return { gateway, services: createAgentConfigurationServices('codex', createAdapterRegistry(), gateway, config) }
}
it('用户级筛选 Instruction，并拒绝越 scope 的直接请求', async () => {
  const { gateway, services } = fixture()
  const result = await services.loadResources('codex')
  expect(result.ok && result.value.resources.map(resource => resource.id)).toEqual(['instruction/user', 'skill/demo'])
  expect((await services.prepareProject({ path: '/ignored', agentId: 'codex', resources: [{ resourceId: 'instruction/project', order: 0 }] })).ok).toBe(false)
  expect(gateway.prepareAgentConfiguration).not.toHaveBeenCalled()
})
it('用户入口使用独立 Native 契约，策略只阻止新增并保留旧引用', async () => {
  const { gateway, services } = fixture()
  vi.mocked(gateway.readAgentLock).mockResolvedValue({ ok: true, value: { schemaVersion: '1.0', agentId: 'codex', updatedAt: '', resources: [{ resourceId: 'plugin/codex/old' }], outputs: [] } })
  await services.prepareProject({ path: '/ignored', agentId: 'codex', resources: [{ resourceId: 'skill/demo' }, { resourceId: 'plugin/codex/new' }] })
  expect(gateway.prepareAgentConfiguration).toHaveBeenCalledWith({ agentId: 'codex', resources: [{ resourceId: 'skill/demo' }, { resourceId: 'plugin/codex/old' }] })
  expect(gateway.applyAgentConfiguration).not.toHaveBeenCalled()
  await services.pendingProject('/ignored')
  await services.resumeProject('/ignored')
  expect(gateway.pendingAgentConfiguration).toHaveBeenCalledWith('codex')
  expect(gateway.resumeAgentConfiguration).toHaveBeenCalledWith('codex')
})
it('用户冲突重新规划仍使用用户目标，执行失败原样返回', async () => {
  const { gateway, services } = fixture()
  const source: ProjectSnapshot = { input: { path: '/home', agentId: 'codex', resources: [{ resourceId: 'instruction/user', order: 0 }] }, projectId: 'codex', lock: null, lockHash: null,
    files: [{ path: '.codex/AGENTS.md', hash: 'old', bytes: [65], executable: false }, { path: '.codex/AGENTS.override.md', hash: null, bytes: null, executable: false }, { path: '.codex/config.toml', hash: null, bytes: null, executable: false }],
    resources: [{ resourceId: 'instruction/user', kind: 'instruction', files: [{ path: 'content.md', bytes: [66], hash: 'body', executable: false }] }],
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

it('概览仅展示 Lock 引用，沿用 Instruction 排序及缺失资源过滤', async () => {
  const { gateway, services } = fixture()
  vi.mocked(gateway.readAgentLock).mockResolvedValue({ ok: true, value: {
    schemaVersion: '1.0', agentId: 'codex', updatedAt: '', outputs: [],
    resources: [{ resourceId: 'skill/demo' }, { resourceId: 'instruction/user', order: 0 }, { resourceId: 'skill/missing' }],
  } })
  const result = await services.loadOverview()
  expect(result.ok && result.value.map(resource => resource.id)).toEqual(['instruction/user', 'skill/demo'])
  expect(gateway.prepareAgentConfiguration).not.toHaveBeenCalled()
  expect(gateway.applyAgentConfiguration).not.toHaveBeenCalled()
})
it('无用户级 Lock 时概览为空，读取失败原样反馈', async () => {
  const { gateway, services } = fixture()
  expect(await services.loadOverview()).toEqual({ ok: true, value: [] })
  expect(gateway.readLibrary).not.toHaveBeenCalled()
  const error = { code: 'operationFailed' as const, params: { path: 'agent-lock.json' } }
  vi.mocked(gateway.readAgentLock).mockResolvedValue({ ok: false, error })
  expect(await services.loadOverview()).toEqual({ ok: false, error })
})
