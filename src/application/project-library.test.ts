import { describe, expect, it, vi } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { LibraryResource } from '../contracts/library'
import { filterLibraryResources, loadProjectLibrary, projectTokenEstimate } from './project-library'
import { filterLibraryBrowser, orderPinnedResources } from './library-browser'

const instruction: LibraryResource = { id: 'instruction/review', kind: 'instruction', name: 'Review', description: 'Code quality', path: '~/.ageneat/library/instructions/review.md', tags: ['engineering'], estimatedTokens: 20 }
const plugin = (agent: string): LibraryResource => ({ ...instruction, id: `plugin/${agent}/review`, kind: 'plugin', estimatedTokens: 999 })

describe('project Library', () => {
  it('uses Library name order for Instruction pickers without changing configured order', () => {
    const resources = ['Zebra', 'module 10', '调研', 'Alpha', 'module 2', '设计'].map((name, index) => ({ ...instruction, id: `instruction/${index}`, name }))
    const original = [...resources]
    const pins = ['instruction/0']
    const visible = filterLibraryResources(resources, 'instruction', '', '')
    expect(visible.map(item => item.name)).toEqual(['调研', '设计', 'Alpha', 'module 2', 'module 10', 'Zebra'])
    expect(orderPinnedResources(visible, pins).map(item => item.id)).toEqual(filterLibraryBrowser(resources, 'instruction', '', '', pins).map(item => item.id))
    expect(filterLibraryResources(resources, 'instruction', 'module', 'engineering').map(item => item.name)).toEqual(['module 2', 'module 10'])
    expect(resources).toEqual(original)
  })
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

it.each(['claude', 'codex'] as const)('%s 项目与 Preset 保留同名不同市场的完整 Plugin 标识', async agent => {
  const { preparePreset } = await import('./preset-workflow')
  const plugins = ['first', 'second'].map(market => ({ ...plugin(agent), id: `plugin/${agent}/review-${market}`, path: `/library/${market}` }))
  const preset: LibraryResource = { ...instruction, id: 'preset/demo', kind: 'preset', preset: { resourceId: 'preset/demo', type: 'preset', name: 'demo', agentId: agent, resources: plugins.map(resource => ({ resourceId: resource.id })) } }
  const catalog = { resources: [...plugins, preset], unavailableCount: 0 }
  const read = async () => ({ ok: true as const, value: catalog })
  const source = vi.fn(async (_id: string, path: string) => ({ ok: true as const, value: { agentId: agent, identifier: `review@${path.split('/').pop()}` } }))
  const result = await loadProjectLibrary(agent, createAdapterRegistry(), read, source)
  expect(result.ok && result.value.resources.filter(r => r.kind === 'plugin').map(r => r.pluginIdentifier)).toEqual(['review@first', 'review@second'])
  const prepared = await preparePreset(preset.id, createAdapterRegistry(), read, source)
  expect(prepared.ok && prepared.value.selection.map(r => r.pluginIdentifier)).toEqual(['review@first', 'review@second'])
  const { createAgentConfigurationServices } = await import('./agent-configuration')
  const user = createAgentConfigurationServices(agent, createAdapterRegistry(), { readLibrary: read, readPluginSource: source } as unknown as import('./agent-configuration').AgentConfigurationGateway)
  const userPreset = await user.preparePreset(preset.id)
  expect(userPreset.ok && userPreset.value.selection.map(r => r.pluginIdentifier)).toEqual(['review@first', 'review@second'])
  expect(userPreset.ok && userPreset.value.pluginIdentifiers).toEqual(['review@first', 'review@second'])
  expect(plugins.every(resource => !('pluginIdentifier' in resource))).toBe(true)
})

it('Plugin 标识读取失败或 Agent 不一致不作为缺失标识继续加载', async () => {
  const read = async () => ({ ok: true as const, value: { resources: [plugin('claude')], unavailableCount: 0 } })
  const error = { ok: false as const, error: { code: 'operationFailed' as const, params: {} } }
  expect(await loadProjectLibrary('claude', createAdapterRegistry(), read, async () => error)).toEqual(error)
  expect(await loadProjectLibrary('claude', createAdapterRegistry(), read, async () => ({ ok: true, value: { agentId: 'codex', identifier: 'review@market' } }))).toMatchObject({ ok: false })
})

it('归档资源保留在完整目录中，仅从选择器隐藏', async () => {
  const { resourcePickerResources } = await import('./project-library')
  const { agentConfig } = await import('../app/agent-config')
  const archived = { ...instruction, archivedAt: '2026-11-06T00:00:00Z' }
  const result = await loadProjectLibrary('claude', createAdapterRegistry(), async () => ({ ok: true, value: { resources: [archived], unavailableCount: 0 } }))
  expect(result.ok && result.value.resources).toEqual([archived])
  expect(resourcePickerResources(agentConfig, 'claude', [archived])).toEqual([])
  expect(filterLibraryResources([archived], 'instruction', '', '')).toEqual([])
})
