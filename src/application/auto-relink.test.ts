import { expect, it, vi } from 'vitest'
import { createAutoRelink } from './auto-relink'
import { createResourceDiscovery } from './resource-discovery'
import { emptyResourcePolicies } from './resource-policy'
import type { AutoImportScan } from '../contracts/project-auto-import'

it('关闭时不扫描、不调用执行；仅传递可读取的单个链接', async () => {
  let enabled = false
  const scan = vi.fn(async () => ({ ok: true as const, value: { skills: [{ name: 'copy', path: 'skills/copy' }, { name: 'demo', path: 'skills/demo', target: '/external/demo' }, { name: 'broken', path: 'skills/broken', target: '/gone', error: 'readFailed' }], files: [], issues: [], linkTargets: { 'skills/demo': '../external/demo' } } }))
  const updateLinks = vi.fn()
  const apply = vi.fn(async () => ({ ok: true as const, value: [{ path: 'skills/demo', target: '.ageneat/library/skills/demo', directTarget: '.ageneat/library/skills/demo', resolvedPath: '/home/.ageneat/library/skills/demo', linkTarget: '/home/.ageneat/library/skills/demo' }] }))
  const service = createAutoRelink({ scan, updateLinks, invalidate: vi.fn() }, apply, () => enabled, emptyResourcePolicies, true)
  await service.run('', 'claude')
  expect(scan).not.toHaveBeenCalled(); expect(apply).not.toHaveBeenCalled()
  enabled = true
  expect(await service.run('', 'claude')).toEqual({ ok: true, value: 1 })
  expect(apply).toHaveBeenCalledWith({ path: '', agentId: 'claude', userScope: true, candidates: [{ name: 'demo', path: 'skills/demo', expectedTarget: '/external/demo', expectedLink: '../external/demo' }] })
  expect(updateLinks).toHaveBeenCalledOnce()
})

it('改指结果直接更新本轮发现数据，不重新扫描', async () => {
  const nativeScan = vi.fn(async () => ({ ok: true as const, value: { skills: [{ name: 'demo', path: 'skills/demo', target: '/external/demo' }], files: [], issues: [], linkTargets: { 'skills/demo': '/external/demo' } } as AutoImportScan }))
  const discovery = createResourceDiscovery({ scan: nativeScan, readLibrary: vi.fn() }, () => ({ paths: { skillRoot: 'skills', mcpPaths: [] }, discover: () => ({ candidates: [], issues: [] }) }))
  await discovery.scan('/project', 'claude')
  await discovery.updateLinks('/project', 'claude', [{ path: 'skills/demo', target: '.ageneat/library/skills/demo', directTarget: '.ageneat/library/skills/demo', resolvedPath: '/home/.ageneat/library/skills/demo', linkTarget: '/home/.ageneat/library/skills/demo' }])
  const found = await discovery.scan('/project', 'claude')
  expect(nativeScan).toHaveBeenCalledOnce()
  expect(found.ok && found.value.directTargets?.['skills/demo']).toBe('.ageneat/library/skills/demo')
  expect(found.ok && found.value.skills[0].target).toBe('.ageneat/library/skills/demo')
  expect(found.ok && found.value.resolvedPaths?.['skills/demo']).toBe('/home/.ageneat/library/skills/demo')
})
