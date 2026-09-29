import { describe, expect, it, vi } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { LibraryResource } from '../contracts/library'
import { filterLibraryResources, loadProjectLibrary, projectTokenEstimate } from './project-library'

const instruction: LibraryResource = { id: 'instruction/review', kind: 'instruction', name: 'Review', description: 'Code quality', path: '~/.ageneat/library/instructions/review.md', tags: ['engineering'], estimatedTokens: 20 }
const plugin = (agent: string): LibraryResource => ({ ...instruction, id: `plugin/${agent}/review`, kind: 'plugin', estimatedTokens: 999 })

describe('project Library', () => {
  it('loads Library once and applies Adapter compatibility without scanning', async () => {
    const read = vi.fn().mockResolvedValue({ ok: true, value: { resources: [instruction, plugin('claude-cli'), plugin('codex-cli')], unavailableCount: 2 } })
    const result = await loadProjectLibrary('claudeCli', createAdapterRegistry(), read)
    expect(read).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ ok: true, value: { resources: [instruction, plugin('claude-cli')], unavailableCount: 2 } })
  })
  it('loads Codex-compatible resources without scanning', async () => {
    const read = vi.fn().mockResolvedValue({ ok: true, value: { resources: [instruction, plugin('claude-cli'), plugin('codex-cli')], unavailableCount: 0 } })
    expect(await loadProjectLibrary('codexCli', createAdapterRegistry(), read)).toEqual({ ok: true, value: { resources: [instruction, plugin('codex-cli')], unavailableCount: 0 } })
    expect(read).toHaveBeenCalledTimes(1)
  })
  it('preserves read failures and handles rejected calls', async () => {
    const error = { ok: false as const, error: { code: 'pathOutOfBounds' as const, params: {} } }
    expect(await loadProjectLibrary('claudeCli', createAdapterRegistry(), async () => error)).toEqual(error)
    expect(await loadProjectLibrary('claudeCli', createAdapterRegistry(), async () => { throw new Error('failed') })).toMatchObject({ ok: false })
  })
  it('combines category, tags and normalized search', () => {
    const resources = [instruction, plugin('claude-cli')]
    expect(filterLibraryResources(resources, 'instruction', ' QUALITY ', 'engineering')).toEqual([instruction])
    expect(filterLibraryResources(resources, 'instruction', '', 'design')).toEqual([])
    expect(filterLibraryResources(resources, 'preset', '', '')).toEqual([])
    expect(filterLibraryResources(resources, 'instruction', 'engineering', '')).toEqual([instruction])
  })
  it('estimates static Instructions only and clears to zero', () => {
    expect(projectTokenEstimate([instruction, plugin('claude-cli'), { ...instruction, kind: 'skill' }])).toBe(20)
    expect(projectTokenEstimate([])).toBe(0)
  })
})
