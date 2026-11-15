import { ResourceList, ResourceListNotice } from '../../components/resource-list'
import { NativeResourceRow } from '../../components/configuration-resource-row'
import { expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { ProjectConfigurationPage as NewProjectPage } from './new-project-page'
import { ProjectWriteControls } from './project-write-controls'
import { Checkbox } from '../../components/form-controls'
import { Switch } from '../../components/switch'
import type { ConfigurationLibraryServices } from '../../../application/project-library'
import type { UserPluginOverview } from '../../../application/user-plugin'
const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, deferred: false, updates: [] as Array<() => void>, effects: [] as Array<() => void | (() => void)> }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial
    return [hooks.values[index], (value: unknown) => { const apply = () => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value }; if (hooks.deferred) hooks.updates.push(apply); else apply() }]
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = { current: initial }
    return hooks.values[index]
  },
  useMemo: (fn: () => unknown) => fn(),
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void | (() => void)) => { hooks.effects.push(effect) },
}))
vi.mock('react-i18next', async () => {
  const { createInstance } = await import('i18next')
  const { enUs } = await import('../../i18n/en-us')
  const i18n = createInstance()
  await i18n.init({ lng: 'en-US', resources: { 'en-US': { translation: enUs } }, interpolation: { escapeValue: false } })
  return { useTranslation: () => ({ t: i18n.t.bind(i18n), i18n }) }
})
vi.mock('../../components/operation-error-modal', () => ({ OperationErrorModal: () => null }))
vi.mock('../../components/status-toast', () => ({ StatusToast: () => null, useStatusToast: () => ({ notification: null, showToast: vi.fn(), dismissToast: vi.fn() }) }))

function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) return node.map(child => find(child, type)).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const element = node as ReactElement<Record<string, unknown>>
  return element.type === type ? element : find(element.props.children as ReactNode, type)
}
it('用户 Edit 开关只生成批量草稿，取消不写入且不修改原始状态', async () => {
  const data: UserPluginOverview = { incomplete: false, issues: [], plugins: [{ identifier: 'demo@market', name: 'demo', enabled: false, hash: 'before', filePath: '.codex/config.toml', validation: { identifier: 'demo@market', scope: 'user', passed: true, installationCheck: { passed: true }, configuration: { status: 'disabled', path: '/home/.codex/config.toml' } } }] }
  const applyProject = vi.fn()
  const services = { loadUserPlugins: vi.fn(async () => ({ ok: true, value: data })), instructionTarget: () => '.codex/AGENTS.md', applyProject } as unknown as ConfigurationLibraryServices
  const onCancel = vi.fn()
  const render = () => { hooks.cursor = 0; hooks.effects = []; return NewProjectPage({ pinSettings: { load: vi.fn(), set: vi.fn() }, scope: 'user', initialProject: { agentId: 'codex', path: '/home' }, services, initialSessions: { hasHistory: vi.fn(), start: vi.fn() }, onChooseProjectFolder: vi.fn(), onCancel, onSaved: vi.fn() }) }
  render(); hooks.effects[2]()
  await Promise.resolve(); await Promise.resolve()
  const initial = render()
  expect(find(initial, Switch)!.props.checked).toBe(false)
  expect(find(initial, ProjectWriteControls)!.props.pluginState).toBeUndefined()
  ;(find(initial, Switch)!.props.onCheckedChange as (value: boolean) => void)(true)
  const edited = render()
  expect(find(edited, Switch)!.props.checked).toBe(true)
  expect(find(edited, ProjectWriteControls)!.props.pluginState).toEqual({ path: '.codex/config.toml', expectedHash: 'before', changes: [{ identifier: 'demo@market', enabled: true }] })
  expect(data.plugins[0].enabled).toBe(false)
  const cancel = (node: ReactNode): ReactElement<Record<string, unknown>> | undefined => {
    if (Array.isArray(node)) return node.map(cancel).find(Boolean)
    if (!node || typeof node !== 'object' || !('props' in node)) return undefined
    const element = node as ReactElement<Record<string, unknown>>
    return element.props.onClick === onCancel ? element : cancel(element.props.children as ReactNode)
  }
  ;(cancel(edited)!.props.onClick as () => void)()
  expect(onCancel).toHaveBeenCalledOnce()
  expect(applyProject).not.toHaveBeenCalled()
})

it('Lock 已有资源删除后可原位恢复，新选资源直接移出', async () => {
  hooks.values = []; hooks.cursor = 0; hooks.effects = []
  const catalog = { resources: ['existing', 'new'].map(name => ({ id: `skill/${name}`, kind: 'skill', name, path: `/library/${name}`, tags: [] })), unavailableCount: 0 }
  const services = {
    instructionTarget: () => '.claude/CLAUDE.md',
    loadResources: async () => ({ ok: true, value: catalog }),
    prepareFolder: async () => ({ ok: true, value: { path: '/project', selection: [catalog.resources[0]], skippedCount: 0, gitIgnoreMode: null } }),
  } as unknown as ConfigurationLibraryServices
  const render = () => { hooks.cursor = 0; hooks.effects = []; return NewProjectPage({ pinSettings: { load: vi.fn(async () => ({ ok: true as const, value: { pinnedResourceIds: [] } })), set: vi.fn() }, initialProject: { agentId: 'claude', path: '/project' }, services, initialSessions: { hasHistory: vi.fn(), start: vi.fn() }, onChooseProjectFolder: vi.fn(), onCancel: vi.fn(), onSaved: vi.fn() }) }
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }
  render(); hooks.effects.forEach(effect => effect()); await settle()
  render(); hooks.effects.forEach(effect => effect()); await settle()
  const { ResourceList, ResourceListNotice } = await import('../../components/resource-list')
  const row = (node: ReactNode): ReactElement<Record<string, unknown>> | undefined => {
    if (Array.isArray(node)) return node.map(row).find(Boolean)
    if (!node || typeof node !== 'object' || !('props' in node)) return undefined
    const element = node as ReactElement<Record<string, unknown>>
    return (element.props.resource as { id?: string })?.id === 'skill/existing' ? element : row(element.props.children as ReactNode)
  }
  const initial = render()
  expect(row(initial)!.props.reversible).toBe(true)
  expect(row(initial)!.props.status).toBeUndefined()
  ;(row(initial)!.props.onRemove as () => void)()
  const removed = render()
  expect(row(removed)!.props.removed).toBe(true)
  const removedRow = row(removed)!
  const renderedRow = (removedRow.type as (props: Record<string, unknown>) => ReactNode)(removedRow.props)
  expect((renderedRow as ReactElement<{ className: string }>).props.className).toContain('is-removed')
  expect(find(renderedRow, Checkbox)!.props.disabled).toBe(true)

  expect(find(removed, ProjectWriteControls)!.props.resources).toEqual([])
  ;(row(removed)!.props.onRemove as () => void)()
  const restored = render()
  expect(row(restored)!.props.removed).toBe(false)
  expect(row(restored)!.props.status).toBeUndefined()
  expect(find(restored, ProjectWriteControls)!.props.resources).toEqual([{ resourceId: 'skill/existing' }])
  ;(find(restored, ResourceList)!.props.onToggleItem as (id: string) => void)('skill/new')
  const added = render()
  expect(find(added, ProjectWriteControls)!.props.resources).toHaveLength(2)
  ;(find(added, ResourceList)!.props.onToggleItem as (id: string) => void)('skill/new')
  expect(find(render(), ProjectWriteControls)!.props.resources).toEqual([{ resourceId: 'skill/existing' }])
})


it.each([{ status: 'existing', scope: 'project' }, { status: 'notInLibrary', scope: 'project' }, { status: 'existing', scope: 'user' }, { status: 'notInLibrary', scope: 'user' }] as const)('$scope / $status Skill 与 MCP 无额外选择时仍提交引用，延迟切换 symlink 不写文件', async ({ status, scope }) => {
  hooks.values = []; hooks.cursor = 0; hooks.deferred = false; hooks.updates = []
  const applyProject = vi.fn()
  const services = {
    instructionTarget: () => '.claude/CLAUDE.md',
    loadResources: async () => ({ ok: true, value: { resources: [], unavailableCount: 0 } }),
    prepareFolder: async () => ({ ok: true, value: null }),
    loadExistingProjectResources: async () => ({ ok: true, value: [{ kind: 'skill', name: 'demo', resourceId: 'skill/demo', path: '.claude/skills/demo', expectedHash: 'hash', contentHash: 'content', skillMetrics: { skillTotalBytes: 2048, preloadBytes: 400, fullLoadBytes: 1024, extraFileCount: 1 }, status, managed: false, symlink: false, action: 'retain' }, { kind: 'mcp', name: 'native', resourceId: 'mcp/native', path: '.mcp.json', expectedHash: 'mcp-hash', status, managed: false, symlink: false, action: 'retain' }] }),
    applyProject,
  } as unknown as ConfigurationLibraryServices
  const render = () => { hooks.cursor = 0; hooks.effects = []; return NewProjectPage({ scope, defaultSkillWriteMode: 'symlink', pinSettings: { load: vi.fn(async () => ({ ok: true as const, value: { pinnedResourceIds: [] } })), set: vi.fn() }, initialProject: { agentId: 'claude', path: '/project' }, services, initialSessions: { hasHistory: vi.fn(), start: vi.fn() }, onChooseProjectFolder: vi.fn(), onCancel: vi.fn(), onSaved: vi.fn() }) }
  render(); hooks.effects.forEach(effect => effect());
  for (let i = 0; i < 8; i++) await Promise.resolve()
  const checkbox = (node: ReactNode): ReactElement<Record<string, unknown>> | undefined => {
    if (Array.isArray(node)) return node.map(checkbox).find(Boolean)
    if (!node || typeof node !== 'object' || !('props' in node)) return undefined
    const el = node as ReactElement<Record<string, unknown>>
    if (el.type === NativeResourceRow) return checkbox(NativeResourceRow(el.props as Parameters<typeof NativeResourceRow>[0]))
    return el.type === Checkbox && el.props['aria-label'] === 'Link: demo' ? el : checkbox(el.props.children as ReactNode)
  }
  const textByClass = (node: ReactNode, className: string): unknown => {
    if (Array.isArray(node)) return node.map(child => textByClass(child, className)).find(value => value !== undefined)
    if (!node || typeof node !== 'object' || !('props' in node)) return undefined
    const el = node as ReactElement<Record<string, unknown>>
    if (el.type === NativeResourceRow) return textByClass(NativeResourceRow(el.props as Parameters<typeof NativeResourceRow>[0]), className)
    return el.props.className === className ? el.props.children : textByClass(el.props.children as ReactNode, className)
  }
  expect(textByClass(render(), 'project-preview-resource__size')).toBe('2.0 KB')
  expect(textByClass(render(), 'project-preview-resource__preload')).toBe('≈ 100 tokens')
  expect((find(render(), ProjectWriteControls)!.props.existingResources as object[])[0]).not.toHaveProperty('skillMetrics')
  expect(find(render(), ProjectWriteControls)!.props.resources).toEqual([{ resourceId: 'skill/demo' }, { resourceId: 'mcp/native' }])
  expect(checkbox(render())!.props.checked).toBe(false)
  expect(find(render(), ProjectWriteControls)!.props.skillModes).toEqual({ 'skill/demo': 'copy' })
  try {
    for (const checked of [true, false, true]) {
      const tree = render()
      hooks.deferred = true
      const event = { currentTarget: { checked } as { checked: boolean } | null }
      ;(checkbox(tree)!.props.onChange as (event: unknown) => void)(event)
      event.currentTarget = null
      hooks.updates.splice(0).forEach(apply => apply())
      hooks.deferred = false
      const next = render()
      expect(checkbox(next)!.props.checked).toBe(checked)
      expect(textByClass(next, 'project-preview-resource__size')).toBe(checked ? '-' : '2.0 KB')
      expect(textByClass(next, 'project-preview-resource__preload')).toBe('≈ 100 tokens')
      expect(find(next, ProjectWriteControls)!.props.skillModes).toEqual({ 'skill/demo': checked ? 'symlink' : 'copy' })
      expect(applyProject).not.toHaveBeenCalled()
    }
  } finally { hooks.deferred = false; hooks.updates = [] }
})

it.each([[false, false], [true, false], [false, true], [true, true]])('Plugin managed=%s library=%s 仅已收录时纳管，删除可撤销', async (managed, inLibrary) => {
  hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.deferred = false; hooks.updates = []
  const services = {
    instructionTarget: () => '.claude/CLAUDE.md',
    loadResources: async () => ({ ok: true, value: { resources: inLibrary ? [{ id: 'plugin/claude/demo', kind: 'plugin', name: 'demo', pluginIdentifier: 'demo@market', tags: [] }] : [], unavailableCount: 0 } }),
    prepareFolder: async () => ({ ok: true, value: null }),
    loadExistingProjectPlugins: async () => ({ ok: true, value: [{ identifier: 'demo@market', name: 'demo', enabled: false, filePath: '.claude/settings.json', hash: 'hash', managed }] }),
  } as unknown as ConfigurationLibraryServices
  const render = () => { hooks.cursor = 0; hooks.effects = []; return NewProjectPage({ pinSettings: { load: vi.fn(async () => ({ ok: true as const, value: { pinnedResourceIds: [] } })), set: vi.fn() }, initialProject: { agentId: 'claude', path: '/project' }, services, initialSessions: { hasHistory: vi.fn(), start: vi.fn() }, onChooseProjectFolder: vi.fn(), onCancel: vi.fn(), onSaved: vi.fn() }) }
  render(); hooks.effects.forEach(effect => effect());
  for (let i = 0; i < 8; i++) await Promise.resolve()
  const { ReversibleRemove } = await import('../../components/reversible-remove')
  const initial = render()
  const row = find(initial, ReversibleRemove)!
  const hasExisting = (node: ReactNode): boolean => {
    if (Array.isArray(node)) return node.some(hasExisting)
    if (!node || typeof node !== 'object' || !('props' in node)) return false
    const el = node as ReactElement<Record<string, unknown>>
    return el.props.status === 'existing' || hasExisting(el.props.children as ReactNode)
  }
  expect(hasExisting(row)).toBe(!managed)
  expect(find(initial, ProjectWriteControls)!.props.pluginRemoval).toEqual(inLibrary ? { path: '.claude/settings.json', expectedHash: 'hash', identifiers: [], retainedIdentifiers: ['demo@market'] } : undefined)
  expect(find(initial, ProjectWriteControls)!.props.resources).toEqual(inLibrary ? [{ resourceId: 'plugin/claude/demo' }] : [])
  ;(row.props.onToggle as () => void)()
  expect(find(render(), ProjectWriteControls)!.props.pluginRemoval).toMatchObject({ identifiers: ['demo@market'], retainedIdentifiers: [] })
  ;(find(render(), ReversibleRemove)!.props.onToggle as () => void)()
  expect(find(render(), ProjectWriteControls)!.props.pluginRemoval).toEqual(inLibrary ? { path: '.claude/settings.json', expectedHash: 'hash', identifiers: [], retainedIdentifiers: ['demo@market'] } : undefined)
})


it('Project 和 Agent Edit 展示 Library API Key，过滤归档并支持搜索，不进入写入草稿', async () => {
  for (const scope of ['project', 'user'] as const) {
    hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.deferred = false
    const loadApiKeyLibrary = vi.fn(async () => ({ ok: true as const, value: { unavailableCount: 0, items: [
      { id: 'apiKey/work', kind: 'apiKey', name: 'Work key', tags: [], description: 'DeepSeek', apiKey: { recordId: 'work', displayName: 'Work key', providerId: 'deepseek', serviceId: 'deepseek-payg', maskedValue: 'sk-***', note: '', usages: [] } },
      { id: 'apiKey/archived', kind: 'apiKey', name: 'Archived', tags: [], description: '', archivedAt: '2026-11-15' },
    ] } }))
    const render = () => { hooks.cursor = 0; hooks.effects = []; return NewProjectPage({ loadApiKeyLibrary, pinSettings: { load: vi.fn(), set: vi.fn() }, scope, initialProject: { agentId: 'claude', path: '/project' }, services: { instructionTarget: () => 'CLAUDE.md' } as unknown as ConfigurationLibraryServices, initialSessions: { hasHistory: vi.fn(), start: vi.fn() }, onChooseProjectFolder: vi.fn(), onCancel: vi.fn(), onSaved: vi.fn() }) }
    const first = find(render(), ResourceList)!
    ;(first.props.onCategoryChange as (id: string) => void)('api')
    render(); hooks.effects[0]()
    await vi.waitFor(() => expect(loadApiKeyLibrary).toHaveBeenCalledOnce())
    await Promise.resolve(); await Promise.resolve()
    const tree = render()
    const list = find(tree, ResourceList)!
    expect(list.props.displayOnly).toBe(true)
    expect((list.props.items as { id: string; icon: string }[]).map(item => item.id)).toEqual(['apiKey/work'])
    expect((list.props.items as { icon: string }[])[0].icon).toContain('deepseek.svg')
    ;(list.props.onToggleItem as (id: string) => void)('apiKey/work')
    expect((find(render(), ResourceList)!.props.selectedIds as Set<string>).has('apiKey/work')).toBe(false)
    ;(list.props.onQueryChange as (value: string) => void)('no match')
    expect(find(render(), ResourceList)!.props.items).toEqual([])
  }
})


it('不支持的 API 范围和用户 Plugin 保留入口，展示说明且不加载候选列表', () => {
  for (const [scope, category] of [['project', 'api'], ['user', 'plugin']] as const) {
    hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.deferred = false
    const loadApiKeyLibrary = vi.fn()
    const services = { instructionTarget: () => 'AGENTS.md', supportsApiConfiguration: (_id: string, target: string) => target === 'user' } as unknown as ConfigurationLibraryServices
    const render = () => { hooks.cursor = 0; hooks.effects = []; return NewProjectPage({ loadApiKeyLibrary, pinSettings: { load: vi.fn(), set: vi.fn() }, scope, initialProject: { agentId: 'codex', path: '/project' }, services, initialSessions: { hasHistory: vi.fn(), start: vi.fn() }, onChooseProjectFolder: vi.fn(), onCancel: vi.fn(), onSaved: vi.fn() }) }
    const first = find(render(), ResourceList)!
    expect((first.props.categories as { id: string }[]).some(item => item.id === category)).toBe(true)
    ;(first.props.onCategoryChange as (id: string) => void)(category)
    const list = find(render(), ResourceList)!
    hooks.effects[0]()
    expect(loadApiKeyLibrary).not.toHaveBeenCalled()
    expect(list.props.items).toEqual([])
    expect(list.props.loading).toBe(false)
    const status = list.props.status as ReactElement<{ message: string }>
    expect(status.type).toBe(ResourceListNotice)
    expect(status.props.message).toContain(category === 'api' ? 'Project-scope API key configuration\nunsupported in Codex' : 'At user scope, Ageneat only provides enable/disable switches for installed plugins.')
  }
})


it('Agent Edit 隐藏只读 Plugin，普通 Plugin 仍显示开关', async () => {
  hooks.values = []; hooks.cursor = 0; hooks.effects = []; hooks.deferred = false
  const data: UserPluginOverview = { incomplete: false, issues: [], plugins: [true, false].map(readOnly => ({ identifier: readOnly ? 'protected' : 'normal', name: readOnly ? 'protected' : 'normal', readOnly, enabled: false, hash: 'base', filePath: '.codex/config.toml', validation: { identifier: readOnly ? 'protected' : 'normal', scope: 'user', passed: true, installationCheck: { passed: true }, configuration: { status: 'disabled', path: '/home/.codex/config.toml' } } })) }
  const services = { instructionTarget: () => 'AGENTS.md', loadUserPlugins: async () => ({ ok: true, value: data }) } as unknown as ConfigurationLibraryServices
  const render = () => { hooks.cursor = 0; hooks.effects = []; return NewProjectPage({ pinSettings: { load: vi.fn(), set: vi.fn() }, scope: 'user', initialProject: { agentId: 'codex', path: '/home' }, services, initialSessions: { hasHistory: vi.fn(), start: vi.fn() }, onChooseProjectFolder: vi.fn(), onCancel: vi.fn(), onSaved: vi.fn() }) }
  render(); hooks.effects[2]()
  await Promise.resolve(); await Promise.resolve()
  const switches: ReactElement<Record<string, unknown>>[] = []
  const collect = (node: ReactNode): void => {
    if (Array.isArray(node)) { node.forEach(collect); return }
    if (!node || typeof node !== 'object' || !('props' in node)) return
    const element = node as ReactElement<Record<string, unknown>>
    if (element.type === Switch) switches.push(element)
    collect(element.props.children as ReactNode)
  }
  collect(render())
  expect(switches.map(item => item.props.label)).toEqual(['Enable normal'])
})
