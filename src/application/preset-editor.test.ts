import { expect, it, vi } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { SavePresetRequest } from '../contracts/preset'
import { createPresetEditorServices, presetCopyName, presetDraft } from './preset-editor'
const item = (id: string, kind: LibraryResource['kind']): LibraryResource => ({ id, kind, name: id, path: id, description: '', tags: [], estimatedTokens: 0 })
const skill = item('skill/example', 'skill')
const claude = item('plugin/claude/example', 'plugin')
const codex = item('plugin/codex/example', 'plugin')
function setup(extra: LibraryResource[] = []) {
  const catalog: LibraryCatalog = { resources: [skill, claude, codex, ...extra], unavailableCount: 0 }
  const read = vi.fn(async () => ({ ok: true as const, value: catalog }))
  const write = vi.fn(async ({ preset }: SavePresetRequest) => {
    const saved: LibraryResource = { ...item(preset.resourceId, 'preset'), name: preset.name, preset, checksum: 'new-checksum' }
    catalog.resources = [...catalog.resources.filter(item => item.id !== saved.id), saved]
    return { ok: true as const, value: saved }
  })
  return { catalog, read, write, service: createPresetEditorServices(createAdapterRegistry(), read, write) }
}
it('新建与另存为生成独立 ID，编辑保留 ID/checksum，保存名称备注和 Skill 模式', async () => {
  const { service, write } = setup()
  const draft = { ...presetDraft(), name: 'Example', note: 'note', selectedIds: [skill.id], skillModes: { [skill.id]: 'copy' as const } }
  const first = await service.save(draft)
  expect(first.ok).toBe(true)
  if (!first.ok) return
  expect(first.value.preset).toMatchObject({ agentId: 'all', skillModes: { [skill.id]: 'copy' } })
  const edit = await service.save({ ...draft, name: 'Renamed', note: 'new note' }, first.value)
  expect(edit.ok && edit.value.id).toBe(first.value.id)
  expect(write.mock.calls[1][0]).toMatchObject({ expectedChecksum: 'new-checksum', preset: { name: 'Renamed', description: 'new note' } })
  const copy = await service.save({ ...draft, name: 'Example-01' })
  expect(copy.ok && copy.value.id).not.toBe(first.value.id)
  expect(write.mock.calls[2][0].expectedChecksum).toBeNull()
})
it('All 不依赖 Agent，Plugin 由 Adapter 确定；拒绝混合宿主', async () => {
  const { service, write } = setup()
  expect(service.owner([skill])).toBe('all')
  expect(service.owner([skill, claude])).toBe('claude')
  expect(service.owner([codex])).toBe('codex')
  expect(service.owner([claude, codex])).toBeNull()
  expect(await service.save({ ...presetDraft(), name: 'Mixed', selectedIds: [claude.id, codex.id] })).toMatchObject({ ok: false })
  expect(write).not.toHaveBeenCalled()
})
it('中文命名递增；副本名称包含归档记录的占位', async () => {
  const { service, catalog } = setup()
  expect((await service.save({ ...presetDraft(), name: '中文' }))).toMatchObject({ ok: true, value: { id: 'preset/preset-01' } })
  expect((await service.save({ ...presetDraft(), name: '另一个' }))).toMatchObject({ ok: true, value: { id: 'preset/preset-02' } })
  catalog.resources.push({ ...item('preset/demo', 'preset'), name: 'Demo-01', archivedAt: 'today' })
  expect(presetCopyName('Demo', catalog)).toBe('Demo-02')
})
it('拒绝缺失、嵌套、新加入的只读引用，原有只读引用可以保留', async () => {
  const readonly = { ...item('mcp/protected', 'mcp'), access: 'readOnly' as const }
  const { service, write } = setup([readonly, item('preset/nested', 'preset')])
  for (const id of ['skill/missing', 'preset/nested', readonly.id]) {
    expect(await service.save({ ...presetDraft(), name: 'No', selectedIds: [id] })).toMatchObject({ ok: false })
  }
  expect(write).not.toHaveBeenCalled()
  const current = { ...item('preset/old', 'preset'), checksum: 'old', preset: { resourceId: 'preset/old', type: 'preset' as const, name: 'Old', agentId: 'all' as const, resources: [{ resourceId: readonly.id }] } }
  expect(await service.save({ ...presetDraft(current), note: 'Updated' }, current)).toMatchObject({ ok: true })
  expect(write.mock.calls[0][0].preset.resources).toEqual([{ resourceId: readonly.id }])
})
it('每次保存重新校验 Library，失败不调用写入', async () => {
  const { service, read, write, catalog } = setup()
  await service.load()
  catalog.resources = []
  expect(await service.save({ ...presetDraft(), name: 'Example', selectedIds: [skill.id] })).toMatchObject({ ok: false })
  expect(read).toHaveBeenCalledTimes(2)
  expect(write).not.toHaveBeenCalled()
})
it('保存的 Skill 模式同时用于 Library 预览和项目预设差异判断', async () => {
  const { resolvePresetResources } = await import('./library-browser')
  const { isPresetModified } = await import('./preset-workflow')
  const { service, catalog } = setup()
  const saved = await service.save({ ...presetDraft(), name: 'Modes', selectedIds: [skill.id], skillModes: { [skill.id]: 'copy' } })
  if (!saved.ok) throw new Error('save failed')
  expect(resolvePresetResources(saved.value.preset!, catalog)[0].skillMode).toBe('copy')
  expect(isPresetModified(saved.value, 'claude', [{ ...skill, skillMode: 'copy' }])).toBe(false)
  expect(isPresetModified(saved.value, 'claude', [{ ...skill, skillMode: 'symlink' }])).toBe(true)
})
