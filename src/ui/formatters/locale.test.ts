import { describe, expect, it } from 'vitest'
import { formatNumber, formatRelativeTime } from './locale'

describe('界面本地化格式', () => {
  it('相对时间使用传入的界面语言，而非系统语言', () => {
    const now = Date.parse('2026-10-17T12:00:00Z')
    const value = now - 20 * 60 * 60 * 1000

    expect(formatRelativeTime(value, 'en-US', now)).toBe('20 hours ago')
    expect(formatRelativeTime(value, 'zh-CN', now)).toBe('20小时前')
  })

  it('数字格式使用传入的界面语言', () => {
    expect(formatNumber(1234567, 'en-US')).toBe('1,234,567')
    expect(formatNumber(1234567, 'de-DE')).toBe('1.234.567')
  })
})
