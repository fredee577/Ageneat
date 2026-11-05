import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { NewInstructionDialog } from './new-instruction-dialog'
import { InstructionEditor } from '../../components/instruction-editor'
import { ActionDialog } from '../../components/action-dialog'
import { UnsavedChangesDialog } from '../../components/unsaved-changes-dialog'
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
it('空白直接关闭；有正文时取消立即确认，继续编辑保留正文，放弃不创建', () => {
  const onClose = vi.fn(), create = vi.fn(), onCreated = vi.fn()
  const render = () => { hooks.cursor = 0; return NewInstructionDialog({ create, onClose, onCreated, availableTags: [] }) }
  find(render(), ActionDialog)!.props.onClose()
  expect(onClose).toHaveBeenCalledOnce(); onClose.mockClear()
  find(render(), InstructionEditor)!.props.onChange('draft')
  const cancel = find(render(), InstructionEditor)!.props.actions.props.children[0]
  cancel.props.onClick()
  expect(onClose).not.toHaveBeenCalled()
  find(render(), UnsavedChangesDialog)!.props.onKeepEditing()
  expect(find(render(), InstructionEditor)!.props.body).toBe('draft')
  find(render(), ActionDialog)!.props.onClose()
  find(render(), UnsavedChangesDialog)!.props.onDiscard()
  expect(onClose).toHaveBeenCalledOnce()
  expect(create).not.toHaveBeenCalled()
  hooks.values = []
  expect(find(render(), UnsavedChangesDialog)).toBeUndefined()
  expect(find(render(), InstructionEditor)!.props.body).toBe('')
})
it('空名称提交提示必填，不调用创建', async () => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })
  try {
    const create = vi.fn()
    const render = () => { hooks.cursor = 0; return NewInstructionDialog({ create, onClose: vi.fn(), onCreated: vi.fn(), availableTags: [] }) }
    await find(render(), InstructionEditor)!.props.onSave()
    expect(create).not.toHaveBeenCalled()
    const fields = find(render(), 'dl')!
    expect(fields.props.children[0].props.children[1].props.children.props['aria-invalid']).toBe(true)
  } finally { vi.unstubAllGlobals() }
})
