import { describe, expect, it, vi } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { LibraryResource } from '../contracts/library'
import { filterLibraryResources, loadProjectLibrary, projectTokenEstimate } from './project-library'

const instruction: LibraryResource = { id: 'instruction/review', kind: 'instruction', name: 'Review', description: 'Code quality', path: '~/.ageneat/library/instructions/review.md', tags: ['engineering'], estimatedTokens: 20 }
const plugin = (agent: string): LibraryResource => ({ ...instruction, id: `plugin/${agent}/review`, kind: 'plugin', estimatedTokens: 999 })

describe('project Library', () => {
  it('loads Library once and applies Adapter compatibility without scanning', async () => {
    const read = vi.fn().mockResolvedValue({ ok: true, value: { resources: [instruction, plugin('claude'), plugin('codex')], unavailableCount: 2 } })
    const result = await loadProjectLibrary('claude', createAdapterRegistry(), read)
    expect(read).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ ok: true, value: { resources: [instruction, plugin('claude')], unavailableCount: 2 } })
  })
  it('loads Codex-compatible resources without scanning', async () => {
    const read = vi.fn().mockResolvedValue({ ok: true, value: { resources: [instruction, plugin('claude'), plugin('codex')], unavailableCount: 0 } })
    expect(await loadProjectLibrary('codex', createAdapterRegistry(), read)).toEqual({ ok: true, value: { resources: [instruction, plugin('codex')], unavailableCount: 0 } })
    expect(read).toHaveBeenCalledTimes(1)
  })
  it('preserves read failures and handles rejected calls', async () => {
    const error = { ok: false as const, error: { code: 'pathOutOfBounds' as const, params: {} } }
    expect(await loadProjectLibrary('claude', createAdapterRegistry(), async () => error)).toEqual(error)
    expect(await loadProjectLibrary('claude', createAdapterRegistry(), async () => { throw new Error('failed') })).toMatchObject({ ok: false })
  })
  it('combines category, tags and normalized search', () => {
    const resources = [instruction, plugin('claude')]
    expect(filterLibraryResources(resources, 'instruction', ' QUALITY ', 'engineering')).toEqual([instruction])
    expect(filterLibraryResources(resources, 'instruction', '', 'design')).toEqual([])
    expect(filterLibraryResources(resources, 'preset', '', '')).toEqual([])
    expect(filterLibraryResources(resources, 'instruction', 'engineering', '')).toEqual([instruction])
  })
  it('estimates static Instructions only and clears to zero', () => {
    expect(projectTokenEstimate([instruction, plugin('claude'), { ...instruction, kind: 'skill' }])).toBe(20)
    expect(projectTokenEstimate([])).toBe(0)
  })
})
