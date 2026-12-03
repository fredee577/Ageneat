import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactNode, ReactElement } from 'react'
import { NativeInstructionContext, NativeInstructionDialog } from './native-instruction-dialog'
import { InstructionEditor } from './instruction-editor'
import { EditableDetailField } from './editable-detail-field'
import { ActionDialog } from './action-dialog'
import { UnsavedChangesDialog } from './unsaved-changes-dialog'
const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, effects: [] as Array<() => void>, notifySaved: vi.fn(), services: { read: vi.fn(), save: vi.fn(), reveal: vi.fn(), canRename: vi.fn(), rename: vi.fn() } }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useContext: (context: unknown) => context === NativeInstructionContext ? hooks.services : hooks.notifySaved, useState: (initial: unknown) => { const i = hooks.cursor++; if (!(i in hooks.values)) hooks.values[i] = initial; return [hooks.values[i], (next: unknown) => { hooks.values[i] = typeof next === 'function' ? next(hooks.values[i]) : next }] }, useEffect: (fn: () => void) => hooks.effects.push(fn) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
function find(node: ReactNode, type: unknown): ReactElement<any> | undefined {
  if (Array.isArray(node)) return node.map(child => find(child, type)).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return
  const element = node as ReactElement<any>
  return element.type === type ? element : find(element.props.children, type)
}
beforeEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = []; vi.clearAllMocks(); hooks.services.read.mockResolvedValue({ ok: true, value: { body: 'original', checksum: 'base', tags: [] } }) })
async function setup(filePath = '/home/.claude/CLAUDE.md') {
  const onClose = vi.fn(), onSaved = vi.fn()
  const render = () => { hooks.cursor = 0; hooks.effects = []; return NativeInstructionDialog({ target: { agentId: 'claude', scope: 'user', path: '', filePath }, onClose, onSaved }) }
  render(); hooks.effects.forEach(fn => fn()); await Promise.resolve()
  return { render, onClose, onSaved }
}
it('未修改和还原原文直接关闭，修改后可放弃或继续编辑', async () => {
  const { render, onClose } = await setup()
  find(render(), ActionDialog)!.props.onClose(); expect(onClose).toHaveBeenCalledOnce(); onClose.mockClear()
  find(render(), InstructionEditor)!.props.onChange('changed')
  find(render(), ActionDialog)!.props.onClose(); expect(onClose).not.toHaveBeenCalled()
  find(render(), UnsavedChangesDialog)!.props.onKeepEditing(); expect(find(render(), UnsavedChangesDialog)).toBeUndefined()
  find(render(), ActionDialog)!.props.onClose(); find(render(), UnsavedChangesDialog)!.props.onDiscard(); expect(onClose).toHaveBeenCalledOnce(); onClose.mockClear()
  find(render(), InstructionEditor)!.props.onChange('original'); find(render(), ActionDialog)!.props.onClose(); expect(onClose).toHaveBeenCalledOnce()
})
it.each([true, false])('确认保存成功=%s：仅成功才关闭，失败保留编辑内容', async success => {
  hooks.services.save.mockResolvedValue(success ? { ok: true, value: { body: 'changed', checksum: 'next', tags: [] } } : { ok: false, error: { code: 'preconditionFailed', params: {} } })
  const { render, onClose, onSaved } = await setup()
  find(render(), InstructionEditor)!.props.onChange('changed'); find(render(), ActionDialog)!.props.onClose()
  find(render(), UnsavedChangesDialog)!.props.onSave(); await Promise.resolve(); await Promise.resolve()
  expect(hooks.services.save).toHaveBeenCalledWith(expect.objectContaining({ body: 'changed', expectedChecksum: 'base' }))
  expect(onClose).toHaveBeenCalledTimes(success ? 1 : 0)
  expect(onSaved).toHaveBeenCalledTimes(success ? 1 : 0)
  expect(hooks.notifySaved).toHaveBeenCalledTimes(success ? 1 : 0)
  expect(find(render(), InstructionEditor)!.props.body).toBe('changed')
})

it('改名保留未保存草稿，后续保存使用新路径', async () => {
  hooks.services.canRename.mockReturnValue(true)
  hooks.services.rename.mockResolvedValue({ ok: true, value: '/home/.claude/rules/team.md' })
  hooks.services.save.mockResolvedValue({ ok: true, value: { body: 'draft', checksum: 'next', tags: [] } })
  const { render, onSaved } = await setup('/home/.claude/rules/rules.md')
  find(render(), InstructionEditor)!.props.onChange('draft')
  const field = () => find(find(render(), ActionDialog)!.props.title, EditableDetailField)!
  expect(field().props.editValue).toBe('rules')
  await field().props.update('team')
  expect(field().props.value).toBe('team.md')
  expect(onSaved).toHaveBeenCalledWith('original', '/home/.claude/rules/team.md')
  expect(find(render(), InstructionEditor)!.props.body).toBe('draft')
  find(render(), InstructionEditor)!.props.onSave()
  await Promise.resolve(); await Promise.resolve()
  expect(hooks.services.save).toHaveBeenCalledWith(expect.objectContaining({ filePath: '/home/.claude/rules/team.md', body: 'draft', expectedChecksum: 'base' }))
})
