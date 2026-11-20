import { describe, expect, it } from 'vitest'
import { resolveSystemLocale } from './settings'

describe('resolveSystemLocale', () => {
  it('uses Chinese for all Chinese system locales', () => {
    for (const language of ['zh', 'zh-CN', 'zh-TW', 'zh-Hant-HK', 'zh_CN']) expect(resolveSystemLocale(language)).toBe('zh-CN')
  })
  it('uses English for other or missing system locales', () => {
    for (const language of ['en-US', 'ja-JP', 'fr-FR', '']) expect(resolveSystemLocale(language)).toBe('en-US')
  })
})
