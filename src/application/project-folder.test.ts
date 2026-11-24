import { expect, it, vi } from 'vitest'
import { combineProjectResources, prepareProjectFolder } from './project-folder'
import type { LibraryResource } from '../contracts/library'
import type { ProjectLock } from '../contracts/project-write'

const a: LibraryResource = { id: 'instruction/a', kind: 'instruction', name: 'A', description: '', path: '', tags: [], estimatedTokens: 1 }
const b = { ...a, id: 'instruction/b' }
const plugin: LibraryResource = { ...a, id: 'plugin/claude/test', kind: 'plugin', version: '2' }
const catalog = { resources: [a, b, plugin], unavailableCount: 0 }
const lock: ProjectLock = { schemaVersion: '1.0', projectId: 'test', agentId: 'claude', updatedAt: '', outputs: [], resources: [{ resourceId: b.id, order: 1 }, { resourceId: a.id, order: 0 }] }
const prepare = (value: ProjectLock | null) => prepareProjectFolder('/project', 'claude', catalog, async () => ({ ok: true, value }))

it('loads instruction references in saved order without mutating the lock', async () => {
  expect(await prepare(lock)).toMatchObject({ ok: true, value: { path: '/project', selection: [a, b], skippedCount: 0 } })
  expect(lock.resources[0].resourceId).toBe(b.id)
})
it('ignores absent or other-agent configuration', async () => {
  expect(await prepare(null)).toEqual({ ok: true, value: null })
  expect(await prepare({ ...lock, agentId: 'codex' })).toEqual({ ok: true, value: null })
})
it('跳过缺失资源，Plugin 版本变化仍按 ID 恢复选择', async () => {
  expect(await prepare({ ...lock, resources: [...lock.resources, { resourceId: 'skill/missing' }, { resourceId: plugin.id, version: '1' }] })).toMatchObject({ ok: true, value: { selection: [a, b, plugin], skippedCount: 1 } })
})
it('rejects duplicate references and invalid instruction ordering', async () => {
  expect((await prepare({ ...lock, resources: [lock.resources[0], lock.resources[0]] })).ok).toBe(false)
  expect((await prepare({ ...lock, resources: [{ resourceId: a.id }] })).ok).toBe(false)
})
it('preserves current choices and order on merge, replaces on replace', () => {
  const existing = { ...b, name: 'Current B' }
  expect(combineProjectResources([existing], [a, b], 'merge')).toEqual([existing, a])
  expect(combineProjectResources([existing], [a, b], 'replace')).toEqual([a, b])
})
it('returns read failure without a prepared change', async () => {
  expect((await prepareProjectFolder('/project', 'claude', catalog, async () => { throw Error('read failed') })).ok).toBe(false)
})

it('按原生输出映射标记 Modified，同文件资源共享状态，缺失实体不误标', async () => {
  const { ClaudeAdapter } = await import('../adapters/claude/adapter')
  const tracked = { ...lock, outputs: [{ path: '.claude/CLAUDE.md', hash: 'baseline', ownedKeys: [] }] }
  const inspect = (hash: string | null) => prepareProjectFolder('/project', 'claude', catalog, async () => ({ ok: true, value: tracked }), {
    adapter: new ClaudeAdapter(), scope: 'project',
    files: async () => ({ ok: true, value: [{ path: '.claude/CLAUDE.md', hash, bytes: null, }] }),
  })
  const changed = await inspect('changed')
  expect(changed.ok && changed.value?.selection.every(resource => resource.modified)).toBe(true)
  const missing = await inspect(null)
  expect(missing.ok && missing.value?.selection.some(resource => resource.modified)).toBe(false)
  expect(tracked.outputs[0].hash).toBe('baseline')
})

it('从 Skill 输出恢复写入方式，供编辑和概览共用', async () => {
  const skill: LibraryResource = { ...a, id: 'skill/demo', kind: 'skill' }
  const result = await prepareProjectFolder('/project', 'claude', { resources: [skill], unavailableCount: 0 }, async () => ({
    ok: true, value: { ...lock, resources: [{ resourceId: skill.id }], outputs: [{ path: '.claude/skills/demo', mode: 'symlink', target: '.ageneat/library/skills/demo', ownedKeys: [] }] },
  }))
  expect(result.ok && result.value?.selection[0].skillMode).toBe('symlink')
})


it('概览忽略 Instruction 引用校验但不改变编辑流程或原始 Lock', async () => {
  const invalid = { ...lock, resources: [{ resourceId: a.id }] }
  const result = await prepareProjectFolder('/project', 'claude', catalog, async () => ({ ok: true, value: invalid }), {
    adapter: undefined, scope: 'project', omitInstructions: true, files: async () => ({ ok: true, value: [] }),
  })
  expect(result).toMatchObject({ ok: true, value: { selection: [] } })
  expect(invalid.resources).toEqual([{ resourceId: a.id }])
  expect((await prepare(invalid)).ok).toBe(false)
})


it('关闭概览差异检测仍读取 Lock 资源，编辑器默认继续检查', async () => {
  const { ClaudeAdapter } = await import('../adapters/claude/adapter')
  const tracked = { ...lock, outputs: [{ path: '.claude/CLAUDE.md', hash: 'baseline', ownedKeys: [] }] }
  const files = vi.fn(async () => ({ ok: true as const, value: [{ path: '.claude/CLAUDE.md', hash: 'changed', bytes: null }] }))
  const inspection = { adapter: new ClaudeAdapter(), scope: 'project' as const, files }
  const read = async () => ({ ok: true as const, value: tracked })
  const overview = await prepareProjectFolder('/project', 'claude', catalog, read, { ...inspection, checkModified: false })
  expect(overview.ok && overview.value?.selection).toHaveLength(2)
  expect(overview.ok && overview.value?.selection.some(row => row.modified)).toBe(false)
  expect(files).not.toHaveBeenCalled()
  const editor = await prepareProjectFolder('/project', 'claude', catalog, read, inspection)
  expect(editor.ok && editor.value?.selection.every(row => row.modified)).toBe(true)
  expect(files).toHaveBeenCalledOnce()
})


it('区分缺失、读取失败与只读资源，提供 ID、名称及读取原因', async () => {
  const readonly = { ...plugin, access: 'readOnly' as const }
  const result = await prepareProjectFolder('/project', 'claude', {
    resources: [readonly], unavailableCount: 1,
    issues: [{ kind: 'skill', name: 'Broken skill', path: '~/.ageneat/library/skills/broken', reason: 'unknownField', field: 'not' }],
  }, async () => ({ ok: true, value: { ...lock, resources: [{ resourceId: 'skill/missing' }, { resourceId: 'skill/broken' }, { resourceId: plugin.id }] } }))
  expect(result).toMatchObject({ ok: true, value: { skippedCount: 3, lockUpdatedAt: lock.updatedAt, skippedResources: [
    { resourceId: 'skill/missing', reason: 'missing' },
    { resourceId: 'skill/broken', name: 'Broken skill', reason: 'readFailed', readReason: 'unknownField', field: 'not' },
    { resourceId: plugin.id, name: plugin.name, reason: 'readOnly' },
  ] } })
})

it('移除仅接受本次跳过的引用，成功后刷新，失败不继续加载', async () => {
  const { removeUnavailableConfigurationReferences } = await import('./project-folder')
  const removeLockReferences = vi.fn(async () => ({ ok: true as const, value: undefined }))
  const prepareFolder = vi.fn(async () => ({ ok: true as const, value: null }))
  const invalidate = vi.fn()
  const services = { removeLockReferences, prepareFolder, discovery: { invalidate } } as unknown as import('./project-library').ConfigurationLibraryServices
  const folder = { path: '/project', selection: [], skippedCount: 1, gitIgnoreMode: null, lockUpdatedAt: 'before', skippedResources: [{ resourceId: 'skill/missing', name: 'missing', kind: 'skill', reason: 'missing' as const }] }
  expect((await removeUnavailableConfigurationReferences(services, folder, 'claude', catalog, ['skill/other'])).ok).toBe(false)
  expect(removeLockReferences).not.toHaveBeenCalled()
  expect(await removeUnavailableConfigurationReferences(services, folder, 'claude', catalog, ['skill/missing'])).toEqual({ ok: true, value: null })
  expect(removeLockReferences).toHaveBeenCalledWith('/project', 'claude', ['skill/missing'], 'before')
  expect(invalidate).toHaveBeenCalledWith('/project', 'claude')
  expect(prepareFolder).toHaveBeenCalledTimes(1)
  services.removeLockReferences = async () => ({ ok: false, error: { code: 'filePermissionDenied', params: {} } })
  expect((await removeUnavailableConfigurationReferences(services, folder, 'claude', catalog, ['skill/missing'])).ok).toBe(false)
  expect(prepareFolder).toHaveBeenCalledTimes(1)
})
