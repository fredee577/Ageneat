import { Annotation, Transaction, type EditorState, type TransactionSpec } from '@codemirror/state'

const externalSync = Annotation.define<boolean>()
const normalized = (text: string) => text.replace(/\r\n?|\n/g, '\n')

function rawOffset(text: string, position: number): number {
  let offset = 0
  for (let index = 0; index < position && offset < text.length; index++, offset++) {
    if (text[offset] === '\r' && text[offset + 1] === '\n') offset++
  }
  return offset
}

export function createEditorDocument(initial: string, onChange: (value: string) => void) {
  let baseline = initial
  let raw = initial
  return {
    sync(state: EditorState, value: string): TransactionSpec | null {
      if (value === raw) return null
      baseline = raw = value
      if (state.doc.toString() === normalized(value)) return null
      // 外部同步不进入撤销记录，也不回报为用户编辑。 / External sync neither enters history nor reports a user edit.
      return { changes: { from: 0, to: state.doc.length, insert: value }, annotations: [externalSync.of(true), Transaction.addToHistory.of(false)] }
    },
    update(transactions: readonly Transaction[]) {
      for (const transaction of transactions) {
        if (!transaction.docChanged || transaction.annotation(externalSync)) continue
        const breaks = raw.match(/\r\n|\r|\n/g) ?? []
        const counts = new Map<string, number>()
        for (const value of breaks) counts.set(value, (counts.get(value) ?? 0) + 1)
        const separator = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '\n'
        let next = '', cursor = 0
        // 只替换编辑范围，保留未编辑部分的混合换行；新增行沿用主要格式。 / Preserve untouched mixed endings; new lines use the dominant format.
        transaction.changes.iterChanges((from, to, _fromNew, _toNew, inserted) => {
          const start = rawOffset(raw, from), end = rawOffset(raw, to)
          next += raw.slice(cursor, start) + inserted.toString().replace(/\n/g, separator)
          cursor = end
        })
        raw = next + raw.slice(cursor)
        // 撤销回原文时恢复精确字节，避免换行差异导致脏状态。 / Restore exact text when undo returns to the baseline.
        if (transaction.newDoc.toString() === normalized(baseline)) raw = baseline
        onChange(raw)
      }
    },
  }
}
