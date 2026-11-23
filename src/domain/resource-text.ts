import type { AppError } from '../contracts/app-error'

export const resourceTextLimits = { name: 50, note: 500 } as const
export function validateResourceText(field: 'name' | 'note', value: string): AppError | null {
  const controls = [...new Set([...value].filter(char => /[\u0000-\u001f\u007f-\u009f]/u.test(char)).map(char =>
    char === '\n' || char === '\r' ? 'lineBreak' : char === '\t' ? 'tab' : char === '\0' ? 'null' : char === '\b' ? 'backspace' : char === '\u007f' ? 'delete' : 'other'))]
  if (controls.length) return { code: 'invalidRequest', params: { reason: 'invalidCharacters', field, characters: controls.join(',') } }
  if (field === 'name' && !value.trim()) return { code: 'invalidRequest', params: { reason: 'nameRequired', field } }
  if ([...value.trim()].length > resourceTextLimits[field]) return { code: 'invalidRequest', params: { reason: 'textTooLong', field, limit: resourceTextLimits[field] } }
  return null
}
