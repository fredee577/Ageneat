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
const plugin: LibraryResource = { ...instruction, id: 'plugin/claude-cli/example', kind: 'plugin', version: '2.0' }
const asResource = (preset: unknown): LibraryResource => ({ ...instruction, id: (preset as PresetDefinition).resourceId, kind: 'preset', name: (preset as PresetDefinition).name, preset: preset as PresetDefinition, checksum: 'read-checksum' })
const reviewResource = asResource(review)
const starterResource = asResource(starter)
const catalog: LibraryCatalog = { resources: [instruction, context, skill, plugin, reviewResource, starterResource], unavailableCount: 0 }
const read = async () => ({ ok: true as const, value: catalog })

describe('Preset 流程', () => {
  it('loads both fixtures and orders Instructions without changing Library', async () => {
    const prepared = await preparePreset(starter.resourceId, createAdapterRegistry(), read)
    expect(prepared.ok && prepared.value.selection.map((resource) => resource.id)).toEqual(['instruction/project-context', 'instruction/review-guidelines'])
    const second = await preparePreset(review.resourceId, createAdapterRegistry(), read)
    expect(second.ok && second.value.selection.map((resource) => resource.id)).toEqual(['instruction/review-guidelines', 'skill/code-review'])
  })
  it('reports missing references and forbids recursive presets and duplicate orders', () => {
    expect(validatePresetSelection({ ...reviewResource.preset!, resources: [{ resourceId: 'instruction/missing', order: 0 }] }, catalog)).toMatchObject({ ok: false, error: { params: { reason: 'missingResource' } } })
    expect(validatePresetSelection({ ...reviewResource.preset!, resources: [{ resourceId: reviewResource.id }] }, catalog)).toMatchObject({ ok: false, error: { params: { reason: 'nestedPreset' } } })
    expect(validatePresetSelection({ ...starterResource.preset!, resources: [{ resourceId: instruction.id, order: 0 }, { resourceId: context.id, order: 0 }] }, catalog)).toMatchObject({ ok: false, error: { params: { reason: 'invalidOrder' } } })
  })
  it('reports Plugin version drift only when both versions are known', () => {
    const result = validatePresetSelection({ ...reviewResource.preset!, resources: [{ resourceId: plugin.id, version: '1.0' }] }, catalog)
    expect(result.ok && result.value.versionChanges).toEqual([{ name: plugin.name, saved: '1.0', current: '2.0' }])
    expect(presetReferences([{ ...plugin, version: undefined }])).toEqual({ ok: true, value: [{ resourceId: plugin.id }] })
  })
  it.each([[undefined, undefined], ['1.0', undefined], [undefined, '2.0']])('allows apply with saved %s and current %s without a false modification', (savedVersion, currentVersion) => {
    const currentPlugin = { ...plugin, version: currentVersion }
    const resource = { ...reviewResource, preset: { ...reviewResource.preset!, resources: [{ resourceId: plugin.id, ...(savedVersion ? { version: savedVersion } : {}) }] } }
    const result = validatePresetSelection(resource.preset, { resources: [currentPlugin], unavailableCount: 0 })
    expect(result.ok && result.value.versionChanges).toEqual([])
    expect(isPresetModified(resource, 'claudeCli', [currentPlugin])).toBe(false)
  })
  it('saves and updates a selection containing an unversioned Plugin', async () => {
    const write = vi.fn(async () => ({ ok: true as const, value: reviewResource }))
    const readUnknown = async () => ({ ok: true as const, value: { resources: [instruction, { ...plugin, version: undefined }], unavailableCount: 0 } })
    for (const current of [undefined, reviewResource]) {
      const result = await savePreset({ agentId: 'claudeCli', selectedIds: [instruction.id, plugin.id], name: 'Unversioned', current }, createAdapterRegistry(), readUnknown, write)
      expect(result.ok).toBe(true)
    }
    expect(write.mock.calls).toHaveLength(2)
    expect(presetReferences([{ ...plugin, version: undefined }])).toEqual({ ok: true, value: [{ resourceId: plugin.id }] })
  })
  it('detects modified selection, Instruction order and Agent but ignores other resource order', () => {
    expect(isPresetModified(reviewResource, 'claudeCli', [instruction, skill])).toBe(false)
    expect(isPresetModified(reviewResource, 'claudeCli', [skill, instruction])).toBe(false)
    expect(isPresetModified(reviewResource, 'claudeCli', [instruction])).toBe(true)
    expect(isPresetModified(starterResource, 'claudeCli', [instruction, context])).toBe(true)
    expect(isPresetModified(reviewResource, 'codexCli', [instruction, skill])).toBe(true)
  })
  it('writes reference-only presets and restricts order/version to their resource kinds', async () => {
    const write = vi.fn(async () => ({ ok: true as const, value: reviewResource }))
    await savePreset({ agentId: 'claudeCli', selectedIds: [skill.id, instruction.id, plugin.id], name: 'New Review', description: 'Description' }, createAdapterRegistry(), read, write)
    expect(write.mock.calls[0]).toEqual([{ expectedChecksum: null, preset: { resourceId: 'preset/new-review', type: 'preset', name: 'New Review', description: 'Description', agentId: 'claudeCli', resources: [{ resourceId: skill.id }, { resourceId: instruction.id, order: 0 }, { resourceId: plugin.id, version: '2.0' }] } }])
  })
  it('updates with the read checksum while preserving identity and absent description', async () => {
    const current = { ...reviewResource, preset: { ...reviewResource.preset!, description: undefined } }
    const write = vi.fn(async () => ({ ok: true as const, value: current }))
    await savePreset({ agentId: 'claudeCli', selectedIds: [instruction.id], name: 'Ignored', description: 'Ignored', current }, createAdapterRegistry(), read, write)
    expect(write.mock.calls[0]).toEqual([{ expectedChecksum: 'read-checksum', preset: { resourceId: current.id, type: 'preset', name: current.name, agentId: 'claudeCli', resources: [{ resourceId: instruction.id, order: 0 }] } }])
  })
  it('refreshes Plugin versions after save so the saved configuration is not marked modified', () => {
    const saved = { ...reviewResource, preset: { ...reviewResource.preset!, resources: [{ resourceId: plugin.id, version: '3.0' }] } }
    const updated = mergeSavedPreset(catalog, saved)
    expect(isPresetModified(saved, 'claudeCli', updated.resources.filter((resource) => resource.id === plugin.id))).toBe(false)
    expect(updated.resources.filter((resource) => resource.id === saved.id)).toHaveLength(1)
  })
  it('does not write an empty selection, supports Codex resources, and preserves native failure', async () => {
    const write = vi.fn(async () => ({ ok: false as const, error: { code: 'preconditionFailed' as const, params: { reason: 'stalePreset' } } }))
    await savePreset({ agentId: 'claudeCli', selectedIds: [], name: 'Test' }, createAdapterRegistry(), read, write)
    await savePreset({ agentId: 'codexCli', selectedIds: [skill.id], name: 'Test' }, createAdapterRegistry(), read, write)
    expect(write).toHaveBeenCalledTimes(1)
    const result = await savePreset({ agentId: 'claudeCli', selectedIds: [instruction.id], name: 'Test' }, createAdapterRegistry(), read, write)
    expect(result).toMatchObject({ ok: false, error: { params: { reason: 'stalePreset' } } })
  })
})
