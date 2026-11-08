import { describe, expect, it, vi } from 'vitest'
import review from '../../test/fixtures/preset-library/presets/code-review.json'
import starter from '../../test/fixtures/preset-library/presets/project-starter.json'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { PresetDefinition } from '../contracts/preset'
import { isPresetModified, mergeSavedPreset, preparePreset, presetReferences, savePreset, validatePresetSelection } from './preset-workflow'

const instruction: LibraryResource = { id: 'instruction/review-guidelines', kind: 'instruction', name: 'Review', description: '', tags: [], estimatedTokens: 20, path: 'instructions/review-guidelines.md' }
const context: LibraryResource = { ...instruction, id: 'instruction/project-context' }
const skill: LibraryResource = { ...instruction, id: 'skill/code-review', kind: 'skill' }
const plugin: LibraryResource = { ...instruction, id: 'plugin/claude/example', kind: 'plugin', version: '2.0' }
const asResource = (preset: unknown): LibraryResource => ({ ...instruction, id: (preset as PresetDefinition).resourceId, kind: 'preset', name: (preset as PresetDefinition).name, preset: preset as PresetDefinition, checksum: 'read-checksum' })
const reviewResource = asResource(review)
const starterResource = asResource(starter)
const catalog: LibraryCatalog = { resources: [instruction, context, skill, plugin, reviewResource, starterResource], unavailableCount: 0 }
const read = async () => ({ ok: true as const, value: catalog })

describe('Preset 流程', () => {
  it('loads both fixtures and orders Instructions without changing Library', async () => {
    const prepared = await preparePreset(starter.resourceId, createAdapterRegistry(), read, undefined, 'claude')
    expect(prepared.ok && prepared.value.selection.map((resource) => resource.id)).toEqual(['instruction/project-context', 'instruction/review-guidelines'])
    const second = await preparePreset(review.resourceId, createAdapterRegistry(), read, undefined, 'claude')
    expect(second.ok && second.value.selection.map((resource) => resource.id)).toEqual(['instruction/review-guidelines', 'skill/code-review'])
  })
  it('reports missing references and forbids recursive presets and duplicate orders', () => {
    expect(validatePresetSelection({ ...reviewResource.preset!, resources: [{ resourceId: 'instruction/missing', order: 0 }] }, catalog)).toMatchObject({ ok: false, error: { params: { reason: 'missingResource' } } })
    expect(validatePresetSelection({ ...reviewResource.preset!, resources: [{ resourceId: reviewResource.id }] }, catalog)).toMatchObject({ ok: false, error: { params: { reason: 'nestedPreset' } } })
    expect(validatePresetSelection({ ...starterResource.preset!, resources: [{ resourceId: instruction.id, order: 0 }, { resourceId: context.id, order: 0 }] }, catalog)).toMatchObject({ ok: false, error: { params: { reason: 'invalidOrder' } } })
  })
  it('Plugin 版本变化不阻断应用或写入版本引用', () => {
    const result = validatePresetSelection({ ...reviewResource.preset!, resources: [{ resourceId: plugin.id, version: '1.0' }] }, catalog)
    expect(result.ok).toBe(true)
    expect(presetReferences([{ ...plugin, version: undefined }])).toEqual({ ok: true, value: [{ resourceId: plugin.id }] })
  })
  it.each([[undefined, undefined], ['1.0', undefined], [undefined, '2.0']])('allows apply with saved %s and current %s without a false modification', (savedVersion, currentVersion) => {
    const currentPlugin = { ...plugin, version: currentVersion }
    const resource = { ...reviewResource, preset: { ...reviewResource.preset!, resources: [{ resourceId: plugin.id, ...(savedVersion ? { version: savedVersion } : {}) }] } }
    const result = validatePresetSelection(resource.preset, { resources: [currentPlugin], unavailableCount: 0 })
    expect(result.ok).toBe(true)
    expect(isPresetModified(resource, 'claude', [currentPlugin])).toBe(false)
  })
  it('saves and updates a selection containing an unversioned Plugin', async () => {
    const write = vi.fn(async () => ({ ok: true as const, value: reviewResource }))
    const readUnknown = async () => ({ ok: true as const, value: { resources: [instruction, { ...plugin, version: undefined }], unavailableCount: 0 } })
    for (const current of [undefined, reviewResource]) {
      const result = await savePreset({ agentId: 'claude', selectedIds: [instruction.id, plugin.id], name: 'Unversioned', current }, createAdapterRegistry(), readUnknown, write)
      expect(result.ok).toBe(true)
    }
    expect(write.mock.calls).toHaveLength(2)
    expect(presetReferences([{ ...plugin, version: undefined }])).toEqual({ ok: true, value: [{ resourceId: plugin.id }] })
  })
  it('detects modified selection, Instruction order and Agent but ignores other resource order', () => {
    expect(isPresetModified(reviewResource, 'claude', [instruction, skill])).toBe(false)
    expect(isPresetModified(reviewResource, 'claude', [skill, instruction])).toBe(false)
    expect(isPresetModified(reviewResource, 'claude', [instruction])).toBe(true)
    expect(isPresetModified(starterResource, 'claude', [instruction, context])).toBe(true)
    expect(isPresetModified(reviewResource, 'codex', [instruction, skill])).toBe(false)
  })
  it('writes reference-only presets and restricts order/version to their resource kinds', async () => {
    const write = vi.fn(async () => ({ ok: true as const, value: reviewResource }))
    await savePreset({ agentId: 'claude', selectedIds: [skill.id, instruction.id, plugin.id], name: 'New Review', description: 'Description' }, createAdapterRegistry(), read, write)
    expect(write.mock.calls[0]).toEqual([{ expectedChecksum: null, preset: { resourceId: 'preset/new-review', type: 'preset', name: 'New Review', description: 'Description', agentId: 'claude', resources: [{ resourceId: skill.id }, { resourceId: instruction.id, order: 0 }, { resourceId: plugin.id }] } }])
  })
  it('中文名称按序编号，跳过已有及归档 Preset', async () => {
    const write = vi.fn(async () => ({ ok: true as const, value: reviewResource }))
    const resources = [...catalog.resources]
    const readNumbered = async () => ({ ok: true as const, value: { ...catalog, resources } })
    for (const suffix of ['01', '02', '03']) {
      await savePreset({ agentId: 'claude', selectedIds: [], name: '中文模板' }, createAdapterRegistry(), readNumbered, write)
      const id = `preset/preset-${suffix}`
      expect(write.mock.calls.at(-1)).toMatchObject([{ preset: { resourceId: id, name: '中文模板' } }])
      resources.push({ ...reviewResource, id, archivedAt: '2026-11-08' })
    }
  })
  it('updates with the read checksum while preserving identity and absent description', async () => {
    const current = { ...reviewResource, preset: { ...reviewResource.preset!, description: undefined } }
    const write = vi.fn(async () => ({ ok: true as const, value: current }))
    await savePreset({ agentId: 'claude', selectedIds: [instruction.id], name: 'Ignored', description: 'Ignored', current }, createAdapterRegistry(), read, write)
    expect(write.mock.calls[0]).toEqual([{ expectedChecksum: 'read-checksum', preset: { resourceId: current.id, type: 'preset', name: current.name, agentId: 'all', resources: [{ resourceId: instruction.id, order: 0 }] } }])
  })
  it('保存 Preset 不改变 Library Plugin 版本', () => {
    const saved = { ...reviewResource, preset: { ...reviewResource.preset!, resources: [{ resourceId: plugin.id, version: '3.0' }] } }
    const updated = mergeSavedPreset(catalog, saved)
    expect(isPresetModified(saved, 'claude', updated.resources.filter((resource) => resource.id === plugin.id))).toBe(false)
    expect(updated.resources.filter((resource) => resource.id === saved.id)).toHaveLength(1)
    expect(updated.resources.find(resource => resource.id === plugin.id)?.version).toBe('2.0')
  })
  it('saves empty universal presets, supports Codex resources, and preserves native failure', async () => {
    const write = vi.fn(async () => ({ ok: false as const, error: { code: 'preconditionFailed' as const, params: { reason: 'stalePreset' } } }))
    await savePreset({ agentId: 'claude', selectedIds: [], name: 'Test' }, createAdapterRegistry(), read, write)
    await savePreset({ agentId: 'codex', selectedIds: [skill.id], name: 'Test' }, createAdapterRegistry(), read, write)
    expect(write).toHaveBeenCalledTimes(2)
    const result = await savePreset({ agentId: 'claude', selectedIds: [instruction.id], name: 'Test' }, createAdapterRegistry(), read, write)
    expect(result).toMatchObject({ ok: false, error: { params: { reason: 'stalePreset' } } })
  })
})

it('通用预设按目标 Agent 应用，切换 Agent 不构成预设修改', async () => {
  for (const target of ['claude', 'codex'] as const) {
    const result = await preparePreset(review.resourceId, createAdapterRegistry(), read, undefined, target)
    expect(result).toMatchObject({ ok: true, value: { agentId: target } })
    if (!result.ok) throw Error('prepare failed')
    expect(result.value.selection.map(resource => resource.id)).toEqual([instruction.id, skill.id])
    expect(isPresetModified(reviewResource, target, result.value.selection)).toBe(false)
  }
})

it('Plugin 引用即使缺失也不会变通用，跨 Agent 应用拒绝', async () => {
  const dedicated = asResource({ ...review, resources: [{ resourceId: plugin.id }] })
  const readDedicated = async () => ({ ok: true as const, value: { resources: [dedicated], unavailableCount: 0 } })
  expect((await preparePreset(dedicated.id, createAdapterRegistry(), readDedicated, undefined, 'codex')).ok).toBe(false)
  expect(await preparePreset(dedicated.id, createAdapterRegistry(), readDedicated, undefined, 'claude')).toMatchObject({ ok: false, error: { params: { reason: 'missingResource' } } })
})

it('保存时无 Plugin 写 all，添加或移除 Plugin 自动切换范围', async () => {
  const write = vi.fn(async (_request: import('../contracts/preset').SavePresetRequest) => ({ ok: true as const, value: reviewResource }))
  for (const ids of [[skill.id], [skill.id, plugin.id], []]) {
    expect((await savePreset({ agentId: 'claude', selectedIds: ids, name: 'Universal' }, createAdapterRegistry(), read, write)).ok).toBe(true)
  }
  expect(write.mock.calls.map(([request]) => request.preset.agentId)).toEqual(['all', 'claude', 'all'])
})

it('应用跳过只读引用但保留原预设，选择差异仍为 Modified', async () => {
  const protectedPlugin = { ...plugin, access: 'readOnly' as const }
  const source = asResource({ ...review, resources: [{ resourceId: skill.id }, { resourceId: plugin.id }] })
  const result = await preparePreset(source.id, createAdapterRegistry(), async () => ({ ok: true, value: { resources: [source, skill, protectedPlugin], unavailableCount: 0 } }), undefined, 'claude')
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.value.selection).toEqual([skill])
  expect(result.value.skippedReadonly).toEqual([protectedPlugin])
  expect(result.value.resource.preset!.resources).toHaveLength(2)
  expect(isPresetModified(result.value.resource, 'claude', result.value.selection)).toBe(true)
})

it('仅只读引用返回空选择和跳过名单；缺失引用仍失败', async () => {
  const source = asResource({ ...review, resources: [{ resourceId: plugin.id }] })
  const run = (resources: LibraryResource[]) => preparePreset(source.id, createAdapterRegistry(), async () => ({ ok: true, value: { resources: [source, ...resources], unavailableCount: 0 } }), undefined, 'claude')
  const result = await run([{ ...plugin, access: 'readOnly' }])
  expect(result.ok && result.value.selection).toEqual([])
  expect(await run([])).toMatchObject({ ok: false, error: { params: { reason: 'missingResource' } } })
})
