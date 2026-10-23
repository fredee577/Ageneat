import { EditorSelection, type Text } from '@codemirror/state'
import { EditorView, ViewPlugin, lineNumbers } from '@codemirror/view'

export function wholeLineSelection(doc: Text, anchor: number, head: number) {
  const first = doc.lineAt(Math.min(anchor, head))
  const last = doc.lineAt(Math.max(anchor, head))
  const end = last.to
  return anchor <= head ? EditorSelection.single(first.from, end) : EditorSelection.single(end, first.from)
}

// 行号仅操作正文选区，拖动监听随手势和编辑器销毁清理。 / Gutter gestures select source text; listeners are cleaned up on release or destruction.
const selectionDrag = ViewPlugin.fromClass(class {
  anchor = 0
  y = 0
  frame = 0
  active = false
  constructor(readonly view: EditorView) {}
  start(from: number, event: MouseEvent) {
    this.stop()
    event.preventDefault()
    this.anchor = event.shiftKey ? this.view.state.selection.main.anchor : from
    this.y = event.clientY
    this.active = true
    this.view.focus()
    this.select(from)
    this.view.dom.ownerDocument.addEventListener('mousemove', this.move)
    this.view.dom.ownerDocument.addEventListener('mouseup', this.stop)
    this.view.dom.ownerDocument.defaultView?.addEventListener('blur', this.stop)
    this.frame = requestAnimationFrame(this.scroll)
  }
  select(head: number) {
    this.view.dispatch({ selection: wholeLineSelection(this.view.state.doc, this.anchor, head), userEvent: 'select.pointer' })
  }
  selectAtPointer() {
    const bounds = this.view.scrollDOM.getBoundingClientRect()
    const y = Math.max(bounds.top, Math.min(bounds.bottom - 1, this.y))
    this.select(this.view.lineBlockAtHeight(y - this.view.documentTop).from)
  }
  move = (event: MouseEvent) => {
    if (!(event.buttons & 1)) { this.stop(); return }
    event.preventDefault()
    this.y = event.clientY
    this.selectAtPointer()
  }
  scroll = () => {
    if (!this.active) return
    const bounds = this.view.scrollDOM.getBoundingClientRect()
    const distance = this.y < bounds.top ? this.y - bounds.top : this.y > bounds.bottom ? this.y - bounds.bottom : 0
    if (distance) { this.view.scrollDOM.scrollTop += Math.max(-20, Math.min(20, distance)); this.selectAtPointer() }
    this.frame = requestAnimationFrame(this.scroll)
  }
  stop = () => {
    this.active = false
    cancelAnimationFrame(this.frame)
    this.view.dom.ownerDocument.removeEventListener('mousemove', this.move)
    this.view.dom.ownerDocument.removeEventListener('mouseup', this.stop)
    this.view.dom.ownerDocument.defaultView?.removeEventListener('blur', this.stop)
  }
  update(update: import('@codemirror/view').ViewUpdate) {
    if (update.docChanged) this.stop()
  }
  destroy() { this.stop() }
})

export const selectableLineNumbers = [selectionDrag, lineNumbers({ domEventHandlers: {
  mousedown(view, line, event) {
    if (!(event instanceof MouseEvent) || event.button !== 0) return false
    view.plugin(selectionDrag)?.start(line.from, event)
    return true
  },
} })]
