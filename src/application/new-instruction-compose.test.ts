import { describe, expect, it } from 'vitest'
import { composeNewInstruction } from './new-instruction-compose'
import { newInstructionPresets } from '../domain/new-instruction-preset'

describe('composeNewInstruction', () => {
  it('按固定顺序重组已选择的双语预设', () => {
    const presets = [newInstructionPresets[2], newInstructionPresets[0]]
    const result = composeNewInstruction('zhCN', presets)

    expect(result.blocks.map((block) => block.id)).toEqual(['target-file', 'language-heading', 'language:zhCN', 'group:communication', 'friendly', 'group:constraints', 'cite-sources'])
    expect(result.content).toContain('所有交流必须使用中文。')
    expect(result.content).toContain('## 交流方式')
    expect(result.content).toContain('使用亲切、鼓励的语气。')
    expect(result.content.startsWith('# instruction.md')).toBe(true)
    expect(result.content).toContain('# instruction.md\n\n## Communication language')
    expect(result.content).toContain('## Communication language')
  })
})
