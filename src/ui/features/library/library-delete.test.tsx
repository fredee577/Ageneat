import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { LibraryPage, type LibraryPageProps } from './library-page'
import { ResourceDeleteDialog } from './resource-delete-dialog'
import { ResourceCopyDialog } from './resource-copy-dialog'
import { Checkbox } from '../../components/form-controls'
import { ActionDialog } from '../../components/action-dialog'

const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, kind: 'preset', readOnly: false, unavailableCount: 0 }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useRef: () => ({ current: false }),
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
  useContext: () => ({ current: null }),
  useState: (initial: unknown) => {
    const index = state.cursor++
    if (!(index in state.values)) state.values[index] = initial === true ? false : initial === 'skill' ? state.kind : typeof initial === 'object' && initial && 'items' in initial ? { items: [{ id: `${state.kind}/demo`, kind: state.kind, name: 'Demo', tags: [], description: '', path: '~/.ageneat/library/mcp/demo', ...(state.readOnly ? { access: 'readOnly' } : {}) }], unavailableCount: state.unavailableCount } : initial
    return [state.values[index], (next: unknown) => { state.values[index] = typeof next === 'function' ? next(state.values[index]) : next }]
  },
}))
vi.mock('../../../app/development-diagnostics', () => ({ isDevelopmentDiagnostics: false }))
vi.mock('../projects/project-overview', () => ({ ManagedResources: () => null }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
function find(node: unknown, predicate: (element: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, any>> | undefined {
  if (Array.isArray(node)) return node.map(item => find(item, predicate)).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return
  const element = node as ReactElement<Record<string, unknown>>
  return predicate(element) ? element : Object.values(element.props).map(value => find(value, predicate)).find(Boolean)
}
beforeEach(() => { state.values = []; state.cursor = 0; state.readOnly = false; state.unavailableCount = 0 })
it.each(['preset', 'apiKey'])('%s 删除必须确认，取消不写入', async kind => {
  state.kind = kind
  const removeEntry = vi.fn(async () => ({ ok: true as const, value: undefined }))
  const props = { removeEntry, instructionServices: {}, mcpServices: {}, agentConfig: { agents: {} }, onDirtyChange: vi.fn(), pinSettings: {}, load: async () => ({ ok: true, value: { items: [], unavailableCount: 0 } }) } as unknown as LibraryPageProps
  const render = () => { state.cursor = 0; return LibraryPage(props) }
  find(render(), element => element.props['aria-label'] === 'libraryPage.deleteResource')!.props.onClick()
  expect(removeEntry).not.toHaveBeenCalled()
  find(render(), element => element.type === ActionDialog)!.props.onClose()
  expect(find(render(), element => element.type === ActionDialog)).toBeUndefined()
  expect(removeEntry).not.toHaveBeenCalled()
  find(render(), element => element.props['aria-label'] === 'libraryPage.deleteResource')!.props.onClick()
  const dialog = find(render(), element => element.type === ActionDialog)!
  await find(dialog.props.footer, element => element.props.variant === 'danger')!.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(removeEntry).toHaveBeenCalledOnce()
  expect(find(render(), element => element.type === ActionDialog)).toBeUndefined()
})

it('归档需要确认，归档列表显示类型字母与恢复入口，恢复后返回正常分类', async () => {
  state.kind = 'preset'
  const setArchive = vi.fn(async (_id: string, archived: boolean) => ({ ok: true as const, value: { entries: archived ? { 'preset/demo': { archivedAt: '2026-11-06T00:00:00Z' } } : {} } }))
  const setArchiveConfirmation = vi.fn(async () => ({ ok: true as const, value: { pinnedResourceIds: [], skipArchiveConfirmation: true } }))
  const props = { setArchive, instructionServices: {}, mcpServices: {}, agentConfig: { agents: {} }, onDirtyChange: vi.fn(), pinSettings: { setArchiveConfirmation } } as unknown as LibraryPageProps
  const render = () => { state.cursor = 0; return LibraryPage(props) }
  find(render(), element => element.props.label === 'libraryPage.archive')!.props.onClick()
  expect(setArchive).not.toHaveBeenCalled()
  expect(find(render(), element => element.type === Checkbox)!.props.checked).toBe(false)
  find(render(), element => element.type === Checkbox)!.props.onChange({ target: { checked: true } })
  find(render(), element => element.type === ActionDialog)!.props.onClose()
  expect(setArchiveConfirmation).not.toHaveBeenCalled()
  expect(setArchive).not.toHaveBeenCalled()
  find(render(), element => element.props.label === 'libraryPage.archive')!.props.onClick()
  expect(find(render(), element => element.type === Checkbox)!.props.checked).toBe(false)
  find(render(), element => element.type === Checkbox)!.props.onChange({ target: { checked: true } })
  const dialog = find(render(), element => element.type === ActionDialog)!
  await find(dialog.props.footer, element => element.props.children === 'libraryPage.archive')!.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(setArchive).toHaveBeenCalledWith('preset/demo', true)
  expect(setArchiveConfirmation).toHaveBeenCalledExactlyOnceWith(true)
  expect(find(render(), element => element.props.className === 'library-resource-list')!.props.items).toEqual([])
  find(render(), element => element.props.className === 'agents-shared-entry')!.props.onClick()
  const tree = render()
  expect(find(tree, element => element.props['aria-label'] === 'libraryPage.tags')).toBeUndefined()
  expect(find(tree, element => element.props['aria-label'] === 'libraryPage.search')).toBeUndefined()
  const list = find(tree, element => element.props.className === 'library-resource-list library-archive-list')!
  expect(list.props.items).toHaveLength(1)
  expect(list.props.items[0].label).toBe('Demo')
  expect(list.props.items[0].leading.props.children).toBe('P')
  expect(list.props.items[0].leading.props.className).toContain('resource-preview-card__type--preset')
  list.props.items[0].action.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(setArchive).toHaveBeenLastCalledWith('preset/demo', false)
  expect(find(render(), element => element.props.className === 'library-resource-list library-archive-list')!.props.items).toEqual([])
  find(render(), element => element.props.className === 'library-category-list')!.props.onSelect('preset')
  expect(find(render(), element => element.props.className === 'library-resource-list')!.props.items).toHaveLength(1)
  find(render(), element => element.props.label === 'libraryPage.archive')!.props.onClick()
  expect(find(render(), element => element.type === ActionDialog)).toBeUndefined()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(setArchive).toHaveBeenCalledTimes(3)
  expect(setArchiveConfirmation).toHaveBeenCalledTimes(1)
})

it('归档失败保留原资源与确认弹窗', async () => {
  state.kind = 'preset'
  const setArchive = vi.fn(async () => ({ ok: false as const, error: { code: 'operationFailed', params: {} } }))
  const props = { setArchive, instructionServices: {}, mcpServices: {}, agentConfig: { agents: {} }, onDirtyChange: vi.fn(), pinSettings: {} } as unknown as LibraryPageProps
  const render = () => { state.cursor = 0; return LibraryPage(props) }
  find(render(), element => element.props.label === 'libraryPage.archive')!.props.onClick()
  const dialog = find(render(), element => element.type === ActionDialog)!
  await find(dialog.props.footer, element => element.props.children === 'libraryPage.archive')!.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(find(render(), element => element.type === ActionDialog)).toBeDefined()
  expect(find(render(), element => element.props.className === 'library-resource-list')!.props.items).toHaveLength(1)
})

it.each([false, true])('MCP 副本复用弹窗，Readonly=%s 时隐藏入口', readOnly => {
  state.kind = 'mcp'; state.readOnly = readOnly
  const copyResource = vi.fn()
  const props = { copyResource, instructionServices: {}, mcpServices: {}, agentConfig: { agents: {} }, onDirtyChange: vi.fn(), pinSettings: {}, load: vi.fn() } as unknown as LibraryPageProps
  const render = () => { state.cursor = 0; return LibraryPage(props) }
  const tree = render()
  const header = find(tree, element => Boolean(element.props.actions))!
  const button = find(header.props.actions, element => element.props.label === 'libraryPage.createCopy')
  if (readOnly) expect(button).toBeUndefined()
  else {
    expect(button!.props.disabled).toBe(false)
    button!.props.onClick()
    const dialog = find(render(), element => element.type === ResourceCopyDialog)!
    expect(dialog.props.resource.kind).toBe('mcp')
    dialog.props.onClose()
    expect(find(render(), element => element.type === ResourceCopyDialog)).toBeUndefined()
  }
  expect(copyResource).not.toHaveBeenCalled()
})

it.each([false, true])('MCP 删除入口遵守 Readonly=%s，确认前不执行删除', readOnly => {
  state.kind = 'mcp'; state.readOnly = readOnly
  const resourceDelete = { prepare: vi.fn(), remove: vi.fn() }
  const props = { resourceDelete, instructionServices: {}, mcpServices: {}, agentConfig: { agents: {} }, onDirtyChange: vi.fn(), pinSettings: {}, load: vi.fn() } as unknown as LibraryPageProps
  const render = () => { state.cursor = 0; return LibraryPage(props) }
  const header = find(render(), element => Boolean(element.props.actions))!
  const button = find(header.props.actions, element => element.props['aria-label'] === 'libraryPage.deleteResource')
  if (readOnly) expect(button).toBeUndefined()
  else {
    expect(button!.props.disabled).toBe(false)
    button!.props.onClick()
    const dialog = find(render(), element => element.type === ResourceDeleteDialog)!
    expect(dialog.props.resourceId).toBe('mcp/demo')
    expect(dialog.props.services).toBe(resourceDelete)
  }
  expect(resourceDelete.remove).not.toHaveBeenCalled()
})


it('资源跳过提示使用可关闭弹窗，并保留跨页面确认状态', () => {
  state.kind = 'preset'; state.unavailableCount = 1
  const onDismissUnavailable = vi.fn()
  const props = { onDismissUnavailable, instructionServices: {}, mcpServices: {}, agentConfig: { agents: {} }, onDirtyChange: vi.fn(), pinSettings: {} } as unknown as LibraryPageProps
  const render = () => { state.cursor = 0; return LibraryPage(props) }
  const tree = render()
  expect(find(tree, element => element.props.className === 'resource-list__message' && element.props.children === 'newProject.unavailableResources')).toBeUndefined()
  const dialog = find(tree, element => element.type === ActionDialog && element.props.title === 'newProject.unavailableResourcesTitle')!
  dialog.props.onClose()
  expect(onDismissUnavailable).toHaveBeenCalledWith('[1,[]]')
  expect(find(render(), element => element.type === ActionDialog && element.props.title === 'newProject.unavailableResourcesTitle')).toBeUndefined()
  state.values = []; state.cursor = 0
  props.dismissedUnavailableKey = '[1,[]]'
  expect(find(render(), element => element.type === ActionDialog && element.props.title === 'newProject.unavailableResourcesTitle')).toBeUndefined()
})
