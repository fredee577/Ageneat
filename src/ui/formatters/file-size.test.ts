import { describe, expect, it } from 'vitest'
import { formatFileSize } from './file-size'

describe('formatFileSize', () => {
  it('小于 1 KB 时仍以 KB 显示', () => {
    expect(formatFileSize(0)).toBe('0.0 KB')
    expect(formatFileSize(512)).toBe('0.5 KB')
  })

  it('按 KB 与 MB 阈值格式化', () => {
    expect(formatFileSize(1024)).toBe('1.0 KB')
    expect(formatFileSize(1024 * 1024)).toBe('1.0 MB')
  })
})
