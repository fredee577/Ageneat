import { selectableLineNumbers } from './line-number-selection'
import { useEffect, useRef } from 'react'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap, drawSelection } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { syntaxHighlighting, HighlightStyle } from '@codemirror/language'
import { markdown } from '@codemirror/lang-markdown'
import { tags } from '@lezer/highlight'
import { json } from '@codemirror/lang-json'

export default function CodeEditor({ value, onChange, language = 'markdown', disabled = false, autoFocus = false, lineWrapping = true }: { value: string; onChange: (value: string) => void; language?: 'markdown' | 'json'; disabled?: boolean; autoFocus?: boolean; lineWrapping?: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorView | null>(null)
  const callback = useRef(onChange); callback.current = onChange
  const editable = useRef(new Compartment())
  useEffect(() => {
    const view = new EditorView({ parent: host.current!, state: EditorState.create({ doc: value, extensions: [
      selectableLineNumbers, history(), drawSelection(), keymap.of([...defaultKeymap, ...historyKeymap]),
      language === 'json' ? json() : markdown(), syntaxHighlighting(HighlightStyle.define([
        { tag: tags.heading, class: 'editor-heading' },
        { tag: tags.strong, class: 'editor-strong' },
        { tag: tags.emphasis, class: 'editor-emphasis' },
        { tag: tags.monospace, class: 'editor-code' },
        { tag: tags.link, class: 'editor-link' },
        { tag: [tags.processingInstruction, tags.punctuation], class: 'editor-punctuation' },
        { tag: tags.string, class: 'editor-string' },
        { tag: [tags.number, tags.bool, tags.null], class: 'editor-value' },
        { tag: tags.propertyName, class: 'editor-property' },
        { tag: tags.comment, class: 'editor-comment' },
      ])), ...(lineWrapping ? [EditorView.lineWrapping] : []),
      editable.current.of([EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled)]),
      EditorView.contentAttributes.of({ 'aria-label': 'Resource source editor', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' }),
      EditorView.theme({ '&': { backgroundColor: '#1b1b1b', color: '#fff' }, '.cm-content': { caretColor: '#fff' }, '.cm-gutters': { backgroundColor: '#1b1b1b', color: '#888', border: 'none' }, '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'var(--editor-selection-background)' } }, { dark: true }),
      EditorView.updateListener.of(update => { if (update.docChanged) callback.current(update.state.doc.toString()) }),
    ] }) }); editor.current = view
    // 异步加载后只接管弹窗初始焦点，不抢走用户已选择的控件。 / Preserve focus if the user already chose another control.
    const focusFrame = autoFocus ? requestAnimationFrame(() => {
      const dialog = host.current?.closest('.action-dialog')
      if (dialog && document.activeElement === dialog) view.focus()
    }) : null
    return () => { if (focusFrame !== null) cancelAnimationFrame(focusFrame); view.destroy(); editor.current = null }
  }, [language, autoFocus, lineWrapping])
  useEffect(() => {
    const view = editor.current
    if (view && view.state.doc.toString() !== value) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } })
  }, [value])
  useEffect(() => { editor.current?.dispatch({ effects: editable.current.reconfigure([EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled)]) }) }, [disabled])
  return <div className="code-editor" ref={host} />
}
