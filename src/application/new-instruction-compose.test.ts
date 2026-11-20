import { describe, expect, it } from 'vitest'
import { composeNewInstruction } from './new-instruction-compose'
import { newInstructionPresets, toggleInstructionPreset } from '../domain/new-instruction-preset'

describe('composeNewInstruction', () => {
  it('只选择跟随我时，仅生成回复语言', () => {
    expect(composeNewInstruction('followUser', [], 'zhCN').content)
      .toBe('# User scope Instructions\n\n## 回复语言\n使用我当前提问的语言回复。')
    expect(composeNewInstruction('enUS', []).content).toContain('Reply in English by default.')
  })

  it('按界面顺序生成已选分组的标题和提示词', () => {
    const selected = newInstructionPresets.filter((option) =>
      ['limit-scope', 'ask-first', 'friendly', 'cite-sources'].includes(option.id)).reverse()
    const result = composeNewInstruction('zhCN', selected)
    expect(result.blocks.map((block) => block.id)).toEqual([
      'title', 'language-heading', 'language:zhCN', 'group:communication', 'friendly',
      'group:constraints', 'cite-sources', 'group:clarification', 'ask-first', 'group:execution', 'limit-scope',
    ])
    expect(result.content).toContain('默认使用中文回复。')
    expect(result.content).toContain('使用温和、鼓励的语气。')
  })

  it('交流风格可多选，需求确认方式可替换并清空', () => {
    let ids: string[] = []
    for (const id of ['friendly', 'professional', 'ask-first', 'discuss-details', 'discuss-details']) {
      const preset = newInstructionPresets.find((option) => option.id === id)!
      ids = toggleInstructionPreset(ids, preset)
      if (id === 'ask-first') expect(ids).toContain('ask-first')
      if (id === 'discuss-details') expect(ids).not.toContain('ask-first')
    }
    expect(ids).toEqual(['friendly', 'professional'])
  })
})
