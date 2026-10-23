import { EditorState } from '@codemirror/state'
import { expect, it } from 'vitest'
import { wholeLineSelection } from './line-number-selection'
it('单行不包含末尾换行，跨行保留中间换行且不包含行号', () => {
  const doc = EditorState.create({ doc: 'first\nsecond\nlast' }).doc
  const single = wholeLineSelection(doc, 6, 6).main
  expect(doc.sliceString(single.from, single.to)).toBe('second')
  const forward = wholeLineSelection(doc, 0, 6).main
  expect(doc.sliceString(forward.from, forward.to)).toBe('first\nsecond')
  const backwards = wholeLineSelection(doc, 13, 0).main
  expect(backwards.anchor).toBe(doc.length)
  expect(doc.sliceString(backwards.from, backwards.to)).toBe(doc.toString())
})
it('末行无换行和空文档不越界', () => {
  const doc = EditorState.create({ doc: 'first\nlast' }).doc
  expect(wholeLineSelection(doc, 6, 6).main.to).toBe(doc.length)
  expect(wholeLineSelection(EditorState.create().doc, 0, 0).main.to).toBe(0)
})
