import { expect, it, vi } from 'vitest'
import { createProjectAutoManage } from './project-auto-manage'
import { createScanAdapterRegistry } from '../app/adapter-registry'
import { emptyResourcePolicies } from './resource-policy'
import type { ProjectResourceInspection } from '../contracts/project-existing'

function fixture() {
  const inspection: ProjectResourceInspection = {
    lock: null, files: ['same', 'changed', 'missing'].map(name => ({ path: `.claude/skills/${name}`, directory: true, hash: name, contentHash: name, bytes: null })),
    resources: ['same', 'changed'].map(name => ({ resourceId: `skill/${name}`, kind: 'skill', files: [{ path: `.ageneat/library/skills/${name}`, hash: name === 'same' ? name : 'different', bytes: null }] })),
  }
  const gateway = { inspectProjectResources: vi.fn(async () => ({ ok: true as const, value: inspection })), autoManageProject: vi.fn(async () => ({ ok: true as const, value: 1 })) }
  let enabled = true
  const service = createProjectAutoManage(createScanAdapterRegistry(), gateway, emptyResourcePolicies, () => enabled)
  return { inspection, gateway, service, disable: () => { enabled = false } }
}
it('仅提交 Library 内容相同且未纳管的资源', async () => {
  const { service, gateway } = fixture()
  expect(await service.run('/project', 'claude')).toEqual({ ok: true, value: 1 })
  expect(gateway.autoManageProject.mock.calls[0]).toEqual([{ path: '/project', agentId: 'claude', candidates: [{ kind: 'skill', name: 'same', resourceId: 'skill/same', path: '.claude/skills/same', expectedHash: 'same', contentHash: 'same', action: 'retain' }] }])
})
it('已纳管和外部软链接跳过，不创建空 lock', async () => {
  const { inspection, service, gateway } = fixture()
  inspection.files[0].target = '/outside'
  expect(await service.run('/project', 'claude')).toEqual({ ok: true, value: 0 })
  expect(gateway.autoManageProject).not.toHaveBeenCalled()
  delete inspection.files[0].target
  inspection.lock = { schemaVersion: '1.0', projectId: 'p', agentId: 'claude', updatedAt: '', resources: [{ resourceId: 'skill/same' }], outputs: [] }
  expect(await service.run('/project', 'claude')).toEqual({ ok: true, value: 0 })
})
it('关闭后不扫描，扫描期间关闭后不提交，重复请求合并', async () => {
  const { service, gateway, disable } = fixture()
  const first = service.run('/project', 'claude')
  expect(service.run('/project', 'claude')).toBe(first)
  disable()
  expect(await first).toEqual({ ok: true, value: 0 })
  expect(gateway.autoManageProject).not.toHaveBeenCalled()
  gateway.inspectProjectResources.mockClear()
  await service.run('/project', 'claude')
  expect(gateway.inspectProjectResources).not.toHaveBeenCalled()
})
it('单项目扫描错误返回结果，不抛出阻塞后续项目', async () => {
  const { service, gateway } = fixture()
  gateway.inspectProjectResources.mockRejectedValueOnce(Error('bad config'))
  expect((await service.run('/bad', 'claude')).ok).toBe(false)
  expect((await service.run('/good', 'claude')).ok).toBe(true)
})

it.each(['claude', 'codex'] as const)('项目 Plugin 按完整标识纳管，保留禁用状态并跳过未入库及已纳管项：%s', async agentId => {
  const { inspection, gateway } = fixture()
  const path = agentId === 'claude' ? '.claude/settings.json' : '.codex/config.toml'
  const content = agentId === 'claude' ? '{"enabledPlugins":{"demo@market":false,"missing@market":true}}' : '[plugins."demo@market"]\nenabled=false\n[plugins."missing@market"]\nenabled=true\n'
  inspection.files = [{ path, hash: 'config', bytes: [...new TextEncoder().encode(content)] }]
  inspection.resources = [{ resourceId: `plugin/${agentId}/demo`, kind: 'plugin', files: [{ path: 'resource-meta.json', hash: 'meta', bytes: [...new TextEncoder().encode(JSON.stringify({ spec: { identifier: 'demo@market' } }))] }] }]
  const service = createProjectAutoManage(createScanAdapterRegistry(), gateway, emptyResourcePolicies, () => true)
  await service.run('/project', agentId)
  expect(gateway.autoManageProject.mock.calls[0]).toEqual([{ path: '/project', agentId, candidates: [{ kind: 'plugin', name: 'demo@market', path, expectedHash: 'config', resourceId: `plugin/${agentId}/demo`, action: 'retain' }] }])
  inspection.lock = { schemaVersion: '1.0', projectId: 'p', agentId, updatedAt: '', resources: [{ resourceId: `plugin/${agentId}/demo` }], outputs: [] }
  expect(await service.run('/project', agentId)).toEqual({ ok: true, value: 0 })
  expect(gateway.autoManageProject).toHaveBeenCalledTimes(1)
})
