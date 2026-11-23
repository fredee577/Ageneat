import { expect, it } from 'vitest'
import { validateResourceText } from './resource-text'
it('名称和备注按码点校验上限，允许清空备注', () => {
  expect(validateResourceText('name', '中'.repeat(50))).toBeNull()
  expect(validateResourceText('name', '😀'.repeat(50))).toBeNull()
  expect(validateResourceText('name', '中'.repeat(51))?.params.reason).toBe('textTooLong')
  expect(validateResourceText('note', '中'.repeat(500))).toBeNull()
  expect(validateResourceText('note', '中'.repeat(501))?.params.reason).toBe('textTooLong')
  expect(validateResourceText('note', '')).toBeNull()
  expect(validateResourceText('name', ' ')?.params.reason).toBe('nameRequired')
})
it('列出控制字符名称，不泄漏输入正文', () => {
  const error = validateResourceText('note', 'private\n\t\n')
  expect(error?.params.characters).toBe('lineBreak,tab')
  expect(JSON.stringify(error)).not.toContain('private')
})
