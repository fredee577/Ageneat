import { EditableDetailField } from '../../components/editable-detail-field'
import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { InstructionDetail } from './instruction-detail'
import { InstructionEditor } from '../../components/instruction-editor'
import { EditorSaveContext } from '../../components/unsaved-changes-dialog'
import type { AgentConfig } from '../../../contracts/agent-config'
vi.mock('../../../app/development-diagnostics', () => ({ isDevelopmentDiagnostics: false }))
const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useEffect: () => {}, useLayoutEffect: () => {},
  useContext: (context: unknown) => context === EditorSaveContext ? { current: null } : () => {},
  useState: (initial: unknown) => {
    const i = hooks.cursor++
    if (!(i in hooks.values)) hooks.values[i] = initial
    return [hooks.values[i], (next: unknown) => { hooks.values[i] = typeof next === 'function' ? next(hooks.values[i]) : next }]
  },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
function find(node: unknown, type: unknown): ReactElement<any> | undefined {
  if (Array.isArray(node)) return node.map(child => find(child, type)).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return
  const element = node as ReactElement<any>
  return element.type === type ? element : find(element.props.children, type)
}
beforeEach(() => { hooks.values = [{ body: '{}', checksum: 'old', tags: [] }, '{}']; hooks.cursor = 0 })
it.each([false, true])('MCP 复用 JSON 编辑器和最大化，readonly=%s', async readOnly => {
  const save = vi.fn(async () => ({ ok: true as const, value: { body: '{"command":"new"}', checksum: 'new', tags: [] } }))
  const render = () => {
    hooks.cursor = 0
    return InstructionDetail({
      resource: { id: 'mcp/demo', kind: 'mcp', name: 'Demo', description: '', tags: [], path: '~/library/mcp/demo', ...(readOnly ? { access: 'readOnly' as const } : {}) },
      services: { read: vi.fn(), save }, agentConfig: {} as AgentConfig,
      availableTags: [], onTagsSaved: vi.fn(), onReveal: vi.fn(), onDirtyChange: vi.fn(),
    })
  }
  let tree = render()
  expect(find(tree, InstructionEditor)!.props).toMatchObject({ language: 'json', readOnly })
  find(tree, InstructionEditor)!.props.onToggleMaximize()
  tree = render()
  expect(tree.props.className).toContain('is-editor-maximized')
  find(tree, InstructionEditor)!.props.onChange('{"command":"new"}')
  find(render(), InstructionEditor)!.props.onSave()
  await Promise.resolve()
  if (readOnly) expect(save).not.toHaveBeenCalled()
  else {
    expect(save).toHaveBeenCalledWith({ resourceId: 'mcp/demo', path: '~/library/mcp/demo', expectedChecksum: 'old', body: '{"command":"new"}' })
    expect(render().props.className).not.toContain('is-editor-maximized')
  }
})

it.each([false, true])('MCP 备注保存保留连接草稿，readonly=%s', async readOnly => {
  const save = vi.fn(async () => ({ ok: true as const, value: { body: '{}', description: '备注', checksum: 'note-version', tags: [] } }))
  const onDescriptionSaved = vi.fn()
  const render = () => {
    hooks.cursor = 0
    return InstructionDetail({ resource: { id: 'mcp/demo', kind: 'mcp', name: 'Demo', description: 'source description', ...(readOnly ? { access: 'readOnly' as const } : {}), tags: [], path: '~/library/mcp/demo' }, services: { read: vi.fn(), save }, agentConfig: {} as AgentConfig, availableTags: [], onTagsSaved: vi.fn(), onDescriptionSaved, onReveal: vi.fn(), onDirtyChange: vi.fn() })
  }
  const fields = (node: unknown): ReactElement<any>[] => {
    if (Array.isArray(node)) return node.flatMap(fields)
    if (!node || typeof node !== 'object' || !('props' in node)) return []
    const el = node as ReactElement<any>
    return el.type === EditableDetailField ? [el] : fields(el.props.children)
  }
  find(render(), InstructionEditor)!.props.onChange('{"command":"draft"}')
  const note = fields(render()).find(field => field.props.label === 'libraryPage.note')!
  expect(note.props.value).toBe('')
  await note.props.update('备注')
  expect(save).toHaveBeenLastCalledWith({ resourceId: 'mcp/demo', path: '~/library/mcp/demo', expectedChecksum: 'old', description: '备注' })
  expect(onDescriptionSaved).toHaveBeenCalledWith('备注')
  if (readOnly) return
  find(render(), InstructionEditor)!.props.onSave()
  await Promise.resolve()
  expect(save).toHaveBeenLastCalledWith({ resourceId: 'mcp/demo', path: '~/library/mcp/demo', expectedChecksum: 'note-version', body: '{"command":"draft"}' })
})

it('获取工具后展示数量，不把未获取误作零', async () => {
  const { Button } = await import('../../components/button')
  const fetchTools = vi.fn(async () => ({ body: '{}', tags: [], checksum: 'old', toolsCatalog: { tools: [{ name: 'demo', sizeBytes: 1024 }], fetchedAt: '2026-11-12T00:00:00Z' } }))
  const render = () => {
    hooks.cursor = 0
    return InstructionDetail({ resource: { id: 'mcp/demo', kind: 'mcp', name: 'Demo', description: '', tags: [], path: '~/library/mcp/demo' }, services: { read: vi.fn(), save: vi.fn(), fetchTools }, agentConfig: {} as AgentConfig, availableTags: [], onTagsSaved: vi.fn(), onReveal: vi.fn(), onDirtyChange: vi.fn() })
  }
  expect(find(render(), Button)!.props.disabled).toBe(false)
  find(render(), Button)!.props.onClick()
  expect(find(render(), Button)!.props.disabled).toBe(true)
  await Promise.resolve()
  expect(find(render(), Button)).toBeUndefined()
  expect(JSON.stringify(render())).toContain('tools × ')
})

it.each([
  [{ code: 'authenticationFailed', httpStatus: 401 }, 'authentication'],
  [{ code: 'authenticationFailed', httpStatus: 403 }, 'permission'],
  [{ code: 'timeout' }, 'timeout'],
  [{ code: 'invalidConfig' }, 'invalidConfig'],
  [{ code: 'missingEnvironmentVariable' }, 'environment'],
])('获取失败显示分类并允许重试 %j', async (error, key) => {
  const { Button } = await import('../../components/button')
  const render = () => {
    hooks.cursor = 0
    return InstructionDetail({ resource: { id: 'mcp/demo', kind: 'mcp', name: 'Demo', description: '', tags: [], path: '~/library/mcp/demo' }, services: { read: vi.fn(), save: vi.fn(), fetchTools: vi.fn(async () => { throw error }) }, agentConfig: {} as AgentConfig, availableTags: [], onTagsSaved: vi.fn(), onReveal: vi.fn(), onDirtyChange: vi.fn() })
  }
  find(render(), Button)!.props.onClick()
  await Promise.resolve()
  expect(find(render(), Button)!.props.disabled).toBe(false)
  expect(JSON.stringify(render())).toContain(`mcpTools.${key}`)
})

it('工具数量打开弹窗，所有工具默认收起', async () => {
  const { ActionDialog } = await import('../../components/action-dialog')
  hooks.values[0] = { body: '{}', checksum: 'old', tags: [], toolsCatalog: { fetchedAt: 'now', tools: [{ name: 'example', description: 'Example description', sizeBytes: 2048 }] } }
  const render = () => {
    hooks.cursor = 0
    return InstructionDetail({ resource: { id: 'mcp/demo', kind: 'mcp', name: 'Demo', description: '', tags: [], path: '~/library/mcp/demo' }, services: { read: vi.fn(), save: vi.fn() }, agentConfig: {} as AgentConfig, availableTags: [], onTagsSaved: vi.fn(), onReveal: vi.fn(), onDirtyChange: vi.fn() })
  }
  function countButton(node: any): any {
    if (Array.isArray(node)) return node.map(countButton).find(Boolean)
    if (!node?.props) return
    return node.props.className === 'library-mcp-tools-count' ? node : countButton(node.props.children)
  }
  expect(find(render(), ActionDialog)).toBeUndefined()
  countButton(render()).props.onClick()
  const dialog = find(render(), ActionDialog)!
  expect(dialog).toBeDefined()
  expect(find(dialog, 'details')!.props.open).toBeUndefined()
  const summary = find(dialog, 'summary')!
  expect(summary.props.children[1].props.children).toBe('example')
  expect(summary.props.children[2].props.children).toEqual(['≈ ', '512', ' tokens'])
  expect(summary.props.children[0].props.className).toContain('ui-symbol--chevron-right')
  dialog.props.onClose()
  expect(find(render(), ActionDialog)).toBeUndefined()
})
