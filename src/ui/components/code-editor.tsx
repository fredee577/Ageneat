import { useEffect, useRef } from 'react'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, drawSelection } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { syntaxHighlighting, HighlightStyle } from '@codemirror/language'
import { markdown } from '@codemirror/lang-markdown'
import { tags } from '@lezer/highlight'
import { json } from '@codemirror/lang-json'

export default function CodeEditor({ value, onChange, language = 'markdown', disabled = false }: { value: string; onChange: (value: string) => void; language?: 'markdown' | 'json'; disabled?: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorView | null>(null)
  const callback = useRef(onChange); callback.current = onChange
  const editable = useRef(new Compartment())
  useEffect(() => {
    const view = new EditorView({ parent: host.current!, state: EditorState.create({ doc: value, extensions: [
      lineNumbers(), history(), drawSelection(), keymap.of([...defaultKeymap, ...historyKeymap]),
      language === 'json' ? json() : markdown(), syntaxHighlighting(HighlightStyle.define([
        { tag: tags.heading, color: '#fff', fontWeight: '600', backgroundColor: '#34416a' },
        { tag: tags.strong, color: '#fff', fontWeight: '700', backgroundColor: '#54365f' },
        { tag: tags.emphasis, color: '#fff', fontStyle: 'italic' },
        { tag: tags.monospace, color: '#fff', backgroundColor: '#254944' },
        { tag: tags.link, color: '#fff', textDecoration: 'underline', textDecorationColor: '#70baff' },
        { tag: [tags.processingInstruction, tags.punctuation], color: '#a9bdff' },
        { tag: tags.string, color: '#a9ebce' },
        { tag: [tags.number, tags.bool, tags.null], color: '#ffd29a' },
        { tag: tags.propertyName, color: '#b9cdff' },
        { tag: tags.comment, color: '#a8b1c2', fontStyle: 'italic' },
      ])), EditorView.lineWrapping,
      editable.current.of([EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled)]),
      EditorView.contentAttributes.of({ 'aria-label': 'Resource source editor', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' }),
      EditorView.theme({ '&': { backgroundColor: '#1b1b1b', color: '#fff' }, '.cm-content': { caretColor: '#fff' }, '.cm-gutters': { backgroundColor: '#1b1b1b', color: '#888', border: 'none' }, '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: '#3b4d75' } }, { dark: true }),
      EditorView.updateListener.of(update => { if (update.docChanged) callback.current(update.state.doc.toString()) }),
    ] }) }); editor.current = view
    return () => { view.destroy(); editor.current = null }
  }, [language])
  useEffect(() => {
    const view = editor.current
    if (view && view.state.doc.toString() !== value) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } })
  }, [value])
  useEffect(() => { editor.current?.dispatch({ effects: editable.current.reconfigure([EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled)]) }) }, [disabled])
  return <div className="code-editor" ref={host} />
}
