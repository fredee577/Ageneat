import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { PluginScanDialog } from './plugin-scan-dialog'
import type { PluginScanRow, PluginScanServices } from '../../../application/plugin-scan'
import { Checkbox } from '../../components/form-controls'
const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, refs: [] as { current: boolean }[], refCursor: 0 }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useRef: (initial: boolean) => { const i = state.refCursor++; return state.refs[i] ??= { current: initial } },
  useState: (initial: unknown) => { const index = state.cursor++; if (!(index in state.values)) state.values[index] = initial; return [state.values[index], (next: unknown) => { state.values[index] = typeof next === 'function' ? next(state.values[index]) : next }] },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => key === 'pluginScan.count' ? `${values?.selected}/${values?.found}/${values?.new}` : key }) }))
function find(node: unknown, match: (e: ReactElement<Record<string, any>>) => boolean): ReactElement<Record<string, any>> | undefined {
  if (Array.isArray(node)) return node.map(item => find(item, match)).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return
  const element = node as ReactElement<Record<string, any>>
  return match(element) ? element : Object.values(element.props).map(item => find(item, match)).find(Boolean)
}
beforeEach(() => { state.values = []; state.cursor = 0; state.refs = []; state.refCursor = 0 })
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
it.each([true, false])('扫描后按 New 选择并正确禁用导入：%s', async hasNew => {
  const row: PluginScanRow = { id: 'plugin/claude/demo', agentId: 'claude', name: 'Demo', identifier: 'demo@market', path: '/demo', description: '', readOnly: false, tags: [], status: hasNew ? 'new' : 'inLibrary', selected: hasNew }
  const imported = vi.fn()
  const services: PluginScanServices = { supports: () => true, scan: vi.fn(async () => ({ ok: true as const, value: { rows: [row], tags: [], failures: [] } })), importSelected: vi.fn(async (rows: PluginScanRow[], update: (row: PluginScanRow) => void) => { rows.forEach(row => update({ ...row, status: 'imported', selected: false })) }) }
  const render = () => { state.cursor = 0; state.refCursor = 0; return PluginScanDialog({ services, agents: ['claude'], config: { schemaVersion: 2, agents: {} }, onClose: vi.fn(), onImported: imported }) }
  expect(find(render(), e => e.props.children?.[1] === 'skillImport.import')?.props.disabled).toBe(true)
  find(render(), e => e.props.children === 'pluginScan.start')!.props.onClick()
  await tick()
  const tree = render()
  expect(services.scan).toHaveBeenCalledWith(['claude'])
  expect(Boolean(find(tree, e => e.type === Checkbox && e.props['aria-label'] === 'Demo'))).toBe(hasNew)
  expect(find(tree, e => e.props.children === `${hasNew ? 1 : 0}/1/${hasNew ? 1 : 0}`)).toBeDefined()
  const button = find(tree, e => e.props.children?.[1] === 'skillImport.import')!
  expect(button.props.disabled).toBe(!hasNew)
  if (hasNew) {
    button.props.onClick(); await tick()
    expect(imported).toHaveBeenCalledOnce()
    expect(find(render(), e => e.props.children === '0/1/0')).toBeDefined()
    expect(find(render(), e => e.type === Checkbox && e.props['aria-label'] === 'Demo')).toBeUndefined()
  }
})

it('New 与 Unavailable 互斥选择，全选只处理当前类型，确认后才删除', async () => {
  const base = { agentId: 'claude' as const, description: '', path: '/demo', identifier: 'demo@market', readOnly: false, tags: [] }
  const rows: PluginScanRow[] = [
    { ...base, id: 'new', name: 'New', status: 'new', selected: true },
    { ...base, id: 'gone', name: 'Gone', status: 'invalid', selected: false },
    { ...base, id: 'readonly', name: 'Readonly', status: 'invalid', selected: false, readOnly: true },
  ]
  const removal = { prepare: vi.fn(async () => ({ entries: [{ row: rows[1], preview: { resourceId: 'gone', checksum: 'x', items: [] } }], skipped: [] })), remove: vi.fn(async (_entries, update) => update('gone', true)) }
  const services: PluginScanServices = { supports: () => true, scan: vi.fn(async () => ({ ok: true as const, value: { rows, tags: [], failures: [] } })), importSelected: vi.fn(), removal }
  const onImported = vi.fn()
  const render = () => { state.cursor = 0; state.refCursor = 0; return PluginScanDialog({ services, agents: ['claude'], config: { schemaVersion: 2, agents: {} }, onClose: vi.fn(), onImported }) }
  const checkbox = (name: string) => find(render(), e => e.type === Checkbox && e.props['aria-label'] === name)
  find(render(), e => e.props.children === 'pluginScan.start')!.props.onClick(); await tick()
  expect(checkbox('Gone')!.props.disabled).toBe(true)
  expect(checkbox('Readonly')).toBeUndefined()
  expect(find(render(), e => e.props.status === 'unavailable' && e.props.hint === 'pluginRemoval.unavailableHint')).toBeDefined()
  checkbox('pluginScan.selectAll')!.props.onChange({ target: { checked: false } })
  expect(checkbox('Gone')!.props.disabled).toBe(false)
  checkbox('Gone')!.props.onChange({ target: { checked: true } })
  expect(checkbox('New')!.props.disabled).toBe(true)
  expect(find(render(), e => e.props.children?.[1] === 'skillImport.import')).toBeUndefined()
  checkbox('pluginScan.selectAll')!.props.onChange({ target: { checked: true } })
  expect(checkbox('New')!.props.checked).toBe(false)
  find(render(), e => e.props.children?.[1] === 'missingPlugin.remove')!.props.onClick(); await tick()
  expect(removal.prepare).toHaveBeenCalledWith([expect.objectContaining({ id: 'gone' })])
  expect(removal.remove).not.toHaveBeenCalled()
  find(render(), e => e.props.children === 'missingPlugin.remove')!.props.onClick(); await tick()
  expect(removal.remove).toHaveBeenCalledOnce()
  expect(onImported).toHaveBeenCalledOnce()
  expect(checkbox('Gone')).toBeUndefined()
  expect(checkbox('New')!.props.disabled).toBe(false)
})
