import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { EditableDetailField } from './editable-detail-field'
import { IconButton } from './icon-button'
import { Input } from './form-controls'
const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = initial
    return [hooks.values[index], (next: unknown) => { hooks.values[index] = next }]
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = { current: initial }
    return hooks.values[index]
  },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
function find(node: unknown, type: unknown): ReactElement<Record<string, any>> | undefined {
  if (Array.isArray(node)) return node.map(value => find(value, type)).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return
  const element = node as ReactElement<Record<string, any>>
  return element.type === type ? element : find(element.props.children, type)
}
const base = { label: 'Note', editLabel: 'Edit note', value: '' }
beforeEach(() => { hooks.values = []; hooks.cursor = 0 })
it('空值只显示编辑入口，取消后丢弃草稿且不保存', () => {
  const update = vi.fn()
  const render = () => { hooks.cursor = 0; return EditableDetailField({ ...base, update }) }
  expect(find(render(), 'form')).toBeUndefined()
  find(render(), IconButton)!.props.onClick()
  find(render(), Input)!.props.onChange({ target: { value: 'draft' } })
  find(render(), Input)!.props.onKeyDown({ key: 'Escape', preventDefault: vi.fn() })
  expect(find(render(), 'form')).toBeUndefined()
  expect(update).not.toHaveBeenCalled()
  find(render(), IconButton)!.props.onClick()
  expect(find(render(), Input)!.props.value).toBe('')
})
it('提交只保存一次，失败保留输入以便重试', async () => {
  const update = vi.fn(async () => ({ ok: false as const, error: { code: 'operationFailed' as const, params: {} } }))
  const render = () => { hooks.cursor = 0; return EditableDetailField({ ...base, update }) }
  find(render(), IconButton)!.props.onClick()
  find(render(), Input)!.props.onChange({ target: { value: 'draft' } })
  const submit = find(render(), 'form')!.props.onSubmit
  submit({ preventDefault: vi.fn() }); submit({ preventDefault: vi.fn() })
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(update).toHaveBeenCalledOnce()
  expect(find(render(), Input)!.props.value).toBe('draft')
})
it('保存成功回传新值并退出编辑', async () => {
  const saved = vi.fn()
  const render = () => { hooks.cursor = 0; return EditableDetailField({ ...base, update: async value => ({ ok: true as const, value: value.trim() }), onSaved: saved }) }
  find(render(), IconButton)!.props.onClick()
  find(render(), Input)!.props.onChange({ target: { value: ' New ' } })
  find(render(), 'form')!.props.onSubmit({ preventDefault: vi.fn() })
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(saved).toHaveBeenCalledWith('New')
  expect(find(render(), 'form')).toBeUndefined()
})
it('超长备注不提交，继续输入后清除提示', () => {
  const update = vi.fn()
  const render = () => { hooks.cursor = 0; return EditableDetailField({ ...base, update }) }
  find(render(), IconButton)!.props.onClick()
  find(render(), Input)!.props.onChange({ target: { value: '中'.repeat(501) } })
  find(render(), 'form')!.props.onSubmit({ preventDefault: vi.fn() })
  expect(update).not.toHaveBeenCalled()
  expect(JSON.stringify(render())).toContain('resourceText.tooLong')
  find(render(), Input)!.props.onChange({ target: { value: 'fixed' } })
  expect(JSON.stringify(render())).not.toContain('resourceText.tooLong')
})
it('未知失败不显示通用报错，也不退出编辑', async () => {
  const render = () => { hooks.cursor = 0; return EditableDetailField({ ...base, update: async () => ({ ok: false, error: { code: 'operationFailed', params: {} } }) }) }
  find(render(), IconButton)!.props.onClick()
  find(render(), 'form')!.props.onSubmit({ preventDefault: vi.fn() })
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(find(render(), 'form')).toBeDefined()
  expect(JSON.stringify(render())).not.toContain('"role":"alert"')
})
