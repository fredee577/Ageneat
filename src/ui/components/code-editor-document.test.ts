import { expect, it, vi } from 'vitest'
import { EditorState, type Transaction } from '@codemirror/state'
import { history, undo, redo } from '@codemirror/commands'
import { createEditorDocument } from './code-editor-document'

function setup(body: string) {
  const onChange = vi.fn()
  const document = createEditorDocument(body, onChange)
  let state = EditorState.create({ doc: body, extensions: [history()] })
  const dispatch = (transaction: Transaction) => { state = transaction.state; document.update([transaction]) }
  return { onChange, document, get state() { return state }, dispatch }
}

it.each(['a\nb\n', 'a\r\nb\r\n', 'a\r\nb\n', 'a\rb\r', ''])('打开和重新打开不回报修改：%j', body => {
  for (let i = 0; i < 2; i++) {
    const editor = setup(body)
    expect(editor.document.sync(editor.state, body)).toBeNull()
    editor.dispatch(editor.state.update({ selection: { anchor: 0 } }))
    expect(editor.onChange).not.toHaveBeenCalled()
  }
})

it.each(['a\nb\n', 'a\r\nb\r\n', 'a\r\nb\n'])('编辑保留换行，撤销还原原文，重做恢复草稿：%j', body => {
  const editor = setup(body)
  editor.dispatch(editor.state.update({ changes: { from: 0, to: 1, insert: 'edited' }, userEvent: 'input' }))
  const edited = body.replace('a', 'edited')
  expect(editor.onChange).toHaveBeenLastCalledWith(edited)
  expect(editor.document.sync(editor.state, edited)).toBeNull()
  expect(undo(editor)).toBe(true)
  expect(editor.onChange).toHaveBeenLastCalledWith(body)
  expect(redo(editor)).toBe(true)
  expect(editor.onChange).toHaveBeenLastCalledWith(edited)
})

it('外部加载仅同步内容，不触发修改或新增撤销记录', () => {
  const editor = setup('old')
  const transaction = editor.document.sync(editor.state, 'new\r\nbody\n')!
  editor.dispatch(editor.state.update(transaction))
  expect(editor.state.doc.toString()).toBe('new\nbody\n')
  expect(editor.onChange).not.toHaveBeenCalled()
  expect(undo(editor)).toBe(false)
})

it('混合换行按编辑位置替换，新增行沿用主要换行格式', () => {
  const editor = setup('a\r\nb\r\nc\n')
  editor.dispatch(editor.state.update({ changes: [{ from: 2, to: 3, insert: 'B\nnew' }, { from: 4, to: 5, insert: 'C' }] }))
  expect(editor.onChange).toHaveBeenLastCalledWith('a\r\nB\r\nnew\r\nC\n')
})

it('外部仅改变换行格式后，后续编辑使用新格式', () => {
  const editor = setup('a\nb')
  expect(editor.document.sync(editor.state, 'a\r\nb')).toBeNull()
  editor.dispatch(editor.state.update({ changes: { from: 2, insert: 'B' } }))
  expect(editor.onChange).toHaveBeenLastCalledWith('a\r\nBb')
})
