import { describe, expect, it } from 'vitest'
import { estimateTokensFromBytes } from './token-estimate'

describe('estimateTokensFromBytes', () => {
  it('统一向上取整字节换算', () => {
    expect(estimateTokensFromBytes(0)).toBe(0)
    expect(estimateTokensFromBytes(1)).toBe(1)
    expect(estimateTokensFromBytes(4)).toBe(1)
    expect(estimateTokensFromBytes(5)).toBe(2)
  })
})
