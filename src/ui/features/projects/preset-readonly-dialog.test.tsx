import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { PresetReadonlyDialog } from './preset-readonly-dialog'
import { ActionDialog } from '../../components/action-dialog'
import type { PreparedPreset } from '../../../application/preset-workflow'
const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const i = hooks.cursor++; if (!(i in hooks.values)) hooks.values[i] = initial; return [hooks.values[i], (next: unknown) => { hooks.values[i] = next }] },
  useRef: (initial: unknown) => { const i = hooks.cursor++; if (!(i in hooks.values)) hooks.values[i] = { current: initial }; return hooks.values[i] },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
function find(node: unknown, type: unknown): ReactElement<any> | undefined {
  if (Array.isArray(node)) return node.map(child => find(child, type)).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return
  const element = node as ReactElement<any>
  return element.type === type ? element : find(element.props.children, type)
}
beforeEach(() => { hooks.values = []; hooks.cursor = 0 })

it('保留不写入；移除失败保留提示，成功更新预设基准', async () => {
  const resource = { id: 'preset/demo', kind: 'preset', name: 'Demo', checksum: 'before', preset: { resources: [] } } as unknown as PreparedPreset['resource']
  const prepared: PreparedPreset = { resource, selection: [], catalog: { resources: [resource], unavailableCount: 0 }, skippedReadonly: [] }
  const remove = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true, value: { ...resource, checksum: 'after' } })
  const onDone = vi.fn()
  const render = () => { hooks.cursor = 0; return PresetReadonlyDialog({ prepared, remove, onDone }) }
  const buttons = () => find(render(), ActionDialog)!.props.footer.props.children
  buttons()[0].props.onClick()
  expect(onDone).toHaveBeenCalledWith(prepared)
  expect(remove).not.toHaveBeenCalled()
  onDone.mockClear()
  buttons()[1].props.onClick(); await Promise.resolve(); await Promise.resolve()
  expect(onDone).not.toHaveBeenCalled()
  expect(find(render(), ActionDialog)!.props.children.at(-1)).toBeTruthy()
  buttons()[1].props.onClick(); await Promise.resolve(); await Promise.resolve()
  expect(remove).toHaveBeenLastCalledWith('preset/demo', 'before')
  expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ resource: expect.objectContaining({ checksum: 'after' }), skippedReadonly: [] }))
})
