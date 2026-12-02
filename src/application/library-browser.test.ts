import { describe, expect, it, vi } from 'vitest'
import { filterLibraryBrowser, loadLibraryBrowser } from './library-browser'
import type { LibraryCatalog } from '../contracts/library'

const catalog: LibraryCatalog = { unavailableCount: 2, resources: [
  { id: 'skill/design', kind: 'skill', name: 'Design', description: 'Visual review', tags: ['ui'], path: '~/.ageneat/library/skills/design', skillMetrics: { skillTotalBytes: 800, preloadBytes: 40, fullLoadBytes: 400, extraFileCount: 1 }, estimatedTokens: 0 },
  { id: 'mcp/search', kind: 'mcp', name: 'Search', description: '', tags: [], path: 'mcp/search', estimatedTokens: 0 },
] }

describe('Library 浏览数据', () => {
  it('一次读取合并名称列表，筛选不重新读取且不改变分类总数', async () => {
    const library = vi.fn(async () => ({ ok: true as const, value: catalog }))
    const keys = vi.fn(async () => ({ ok: true as const, value: [{ recordId: 'one', displayName: 'Example', providerId: 'deepseek', serviceId: 'deepseek-payg', maskedValue: '••••', note: '', usages: [], value: 'must-not-reach-view' }] }))
    const result = await loadLibraryBrowser(library, keys)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.value.items[0]).toMatchObject({ path: catalog.resources[0].path, skillMetrics: catalog.resources[0].skillMetrics })
    expect(result.value.items).toHaveLength(3)
    expect(result.value.unavailableCount).toBe(2)
    expect(JSON.stringify(result)).not.toContain('must-not-reach-view')
    expect(filterLibraryBrowser(result.value.items, 'skill', 'ui', ' VISUAL ')).toHaveLength(1)
    expect(filterLibraryBrowser(result.value.items, 'skill', 'other', '')).toHaveLength(0)
    expect(result.value.items).toHaveLength(3)
    expect(library).toHaveBeenCalledTimes(1)
    expect(keys).toHaveBeenCalledTimes(1)
  })
  it('来源读取失败交由现有错误反馈处理', async () => {
    const error = { code: 'operationFailed' as const, params: {} }
    expect(await loadLibraryBrowser(async () => ({ ok: true, value: catalog }), async () => ({ ok: false, error }))).toEqual({ ok: false, error })
  })
})

it('Preset 从本次目录按顺序解析引用，跳过丢失项并去重', async () => {
  const { resolvePresetResources } = await import('./library-browser')
  expect(resolvePresetResources({ resourceId: 'preset/demo', type: 'preset', name: 'Demo', agentId: 'claude', resources: [
    { resourceId: 'skill/design', order: 2 }, { resourceId: 'mcp/search', order: 1 }, { resourceId: 'skill/missing' }, { resourceId: 'skill/design', order: 3 },
  ] }, catalog).map(item => item.id)).toEqual(['mcp/search', 'skill/design'])
})

it('Skill 标签保存传递原标签校验，整理输入并保留写入错误', async () => {
  const { saveLibraryResourceTags } = await import('./library-browser')
  const resource = catalog.resources[0]
  const error = { code: 'preconditionFailed' as const, params: {} }
  const write = vi.fn(async () => ({ ok: false as const, error }))
  expect(await saveLibraryResourceTags(resource, [' coding ', 'coding', ''], write)).toEqual({ ok: false, error })
  expect(write).toHaveBeenCalledWith({ resourceId: resource.id, path: resource.path, expectedTags: resource.tags, tags: ['coding'] })
  await saveLibraryResourceTags(catalog.resources[1], [], write)
  expect(write).toHaveBeenCalledTimes(1)
})

it('仅为 Preset 和 Plugin 提供所属 Agent', async () => {
  const result = await loadLibraryBrowser(async () => ({ ok: true, value: { unavailableCount: 0, resources: [
    { ...catalog.resources[0], id: 'plugin/codex/demo', kind: 'plugin' },
    { ...catalog.resources[0], id: 'preset/demo', kind: 'preset', preset: { resourceId: 'preset/demo', type: 'preset', name: 'Demo', agentId: 'claude', resources: [] } },
    catalog.resources[0],
  ] } }), async () => ({ ok: true, value: [] }))
  expect(result.ok && result.value.items.map(item => item.agentId)).toEqual(['codex', 'all', undefined])
})

it('按分类筛选后稳定置顶，不显示筛选外资源，不改变源数据', () => {
  const items = ['a', 'b', 'c', 'd'].map(name => ({ id: `skill/${name}`, kind: 'skill', name, tags: name === 'b' ? ['coding'] : [], description: '' }))
  const pins = ['skill/d', 'skill/b', 'mcp/demo', 'skill/missing']
  expect(filterLibraryBrowser(items, 'skill', '', '', pins).map(i => i.name)).toEqual(['b', 'd', 'a', 'c'])
  expect(filterLibraryBrowser(items, 'skill', 'coding', '', pins).map(i => i.name)).toEqual(['b'])
  expect(filterLibraryBrowser(items, 'skill', '', 'a', pins).map(i => i.name)).toEqual(['a'])
  expect(filterLibraryBrowser(items, 'mcp', '', '', pins)).toEqual([])
  expect(items.map(i => i.name)).toEqual(['a', 'b', 'c', 'd'])
})

it('仅 Preset 和 API Key 支持直接删除，失败向上返回', async () => {
  const { removeLibraryEntry } = await import('./library-browser')
  const remove = vi.fn(async () => ({ ok: true as const, value: undefined }))
  for (const kind of ['preset', 'apiKey']) {
    expect((await removeLibraryEntry({ id: `${kind}/demo`, kind, name: 'Demo', tags: [], description: '' }, remove)).ok).toBe(true)
  }
  expect(remove.mock.calls).toEqual([['preset/demo'], ['apiKey/demo']])
  remove.mockClear()
  expect((await removeLibraryEntry({ id: 'skill/demo', kind: 'skill', name: 'Demo', tags: [], description: '' }, remove)).ok).toBe(false)
  expect(remove).not.toHaveBeenCalled()
  expect((await removeLibraryEntry({ id: 'preset/demo', kind: 'preset', name: 'Demo', tags: [], description: '' }, async () => { throw Error('failed') })).ok).toBe(false)
})

it('归档仅过滤列表，保留完整目录与 Preset 引用，并合并 API 归档状态', async () => {
  const archivedAt = '2026-11-06T00:00:00Z'
  const archived = { ...catalog, archive: { entries: { 'apiKey/one': { archivedAt } } }, resources: catalog.resources.map(resource => ({ ...resource, archivedAt })) }
  const result = await loadLibraryBrowser(async () => ({ ok: true, value: archived }), async () => ({ ok: true, value: [{ recordId: 'one', displayName: 'Key', providerId: 'deepseek', serviceId: 'deepseek-payg', maskedValue: '••••', note: '', usages: [] }] }))
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.value.items).toHaveLength(3)
  expect(result.value.items.every(item => item.archivedAt === archivedAt)).toBe(true)
  expect(filterLibraryBrowser(result.value.items, 'skill', '', '')).toEqual([])
  expect(filterLibraryBrowser(result.value.items, 'apiKey', '', '')).toEqual([])
  const { resolvePresetResources } = await import('./library-browser')
  expect(resolvePresetResources({ resourceId: 'preset/demo', type: 'preset', name: 'Demo', agentId: 'all', resources: [{ resourceId: 'skill/design' }] }, archived)).toEqual([archived.resources[0]])
})

it('归档列表按资源类型分组，同类按归档时间倒序，排除未归档项', async () => {
  const { archivedLibraryItems } = await import('./library-browser')
  const items = ['apiKey', 'skill', 'plugin', 'instruction', 'mcp', 'preset'].map(kind => ({ id: `${kind}/demo`, kind, name: kind, tags: [], description: '', archivedAt: '2026-11-06T01:00:00Z' }))
  const later = { ...items[1], id: 'skill/later', archivedAt: '2026-11-06T02:00:00Z' }
  const result = archivedLibraryItems([...items, later, { ...later, id: 'skill/visible', archivedAt: undefined }])
  expect(result.map(item => item.id)).toEqual(['preset/demo', 'instruction/demo', 'skill/later', 'skill/demo', 'plugin/demo', 'mcp/demo', 'apiKey/demo'])
  expect(items[0].kind).toBe('apiKey')
})

it('Library 置顶优先，同组按显示名称自然排序，不使用文件顺序且不修改输入', () => {
  const items = [
    { id: 'instruction/a', name: 'Module 10' },
    { id: 'instruction/b', name: 'module 2' },
    { id: 'instruction/c', name: 'Zebra' },
    { id: 'instruction/d', name: 'Alpha' },
  ].map(item => ({ ...item, kind: 'instruction', tags: [], description: '' }))
  const original = structuredClone(items)
  expect(filterLibraryBrowser(items, 'instruction', '', '').map(item => item.name)).toEqual(['Alpha', 'module 2', 'Module 10', 'Zebra'])
  expect(filterLibraryBrowser(items, 'instruction', '', '', ['instruction/c', 'instruction/d']).map(item => item.name)).toEqual(['Alpha', 'Zebra', 'module 2', 'Module 10'])
  expect(items).toEqual(original)
})
