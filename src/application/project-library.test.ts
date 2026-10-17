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

it('resourcePicker 仅过滤候选，默认加载且保留完整目录与 Preset', async () => {
  const { resourcePickerResources } = await import('./project-library')
  const config: import('../contracts/agent-config').AgentConfig = { schemaVersion: 1, agents: { codex: { info: { name: 'Codex', logo: 'logo', editions: ['cli'] }, resourcePicker: { plugin: { load: false }, instruction: { load: true } } } } }
  const resources = [instruction, plugin('codex'), { ...instruction, id: 'preset/example', kind: 'preset' as const }]
  expect(resourcePickerResources(config, 'codex', resources).map(resource => resource.kind)).toEqual(['instruction', 'preset'])
  expect(resourcePickerResources(config, 'claude', resources)).toEqual(resources)
  expect(resources).toHaveLength(3)
})

it('当前产品配置允许用户级与项目级选择 Codex Plugin', async () => {
  const { agentConfig } = await import('../app/agent-config')
  const { resourcePickerResources } = await import('./project-library')
  const { createAgentConfigurationServices } = await import('./agent-configuration')
  const catalog = { resources: [plugin('claude'), plugin('codex')], unavailableCount: 0 }
  const readLibrary = vi.fn(async () => ({ ok: true as const, value: catalog }))
  const adapters = createAdapterRegistry()
  const user = createAgentConfigurationServices('codex', adapters, { readLibrary } as unknown as import('./agent-configuration').AgentConfigurationGateway)
  for (const result of [await user.loadResources('codex'), await loadProjectLibrary('codex', adapters, readLibrary)]) {
    expect(result.ok).toBe(true)
    if (result.ok) expect(resourcePickerResources(agentConfig, 'codex', result.value.resources).map(item => item.id)).toEqual(['plugin/codex/review'])
  }
})
