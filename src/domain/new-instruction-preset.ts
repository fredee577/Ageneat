export type NewInstructionLanguage = 'followUser' | 'enUS' | 'zhCN'
export type NewInstructionGroupId = 'communication' | 'constraints' | 'additional'

export interface NewInstructionPreset {
  groupId: NewInstructionGroupId
  id: string
  label: { enUS: string, zhCN: string }
  prompt: { enUS: string, zhCN: string }
}

export const newInstructionGroupHeadings: Record<NewInstructionGroupId, { enUS: string, zhCN: string }> = {
  communication: { enUS: 'communication style', zhCN: '交流方式' },
  constraints: { enUS: 'behavior constraints', zhCN: '行为约束' },
  additional: { enUS: 'other additions', zhCN: '其他追加' },
}

export const newInstructionPresets: readonly NewInstructionPreset[] = [
  {
    groupId: 'communication',
    id: 'friendly',
    label: { enUS: 'Friendly & encouraging', zhCN: '亲切鼓励' },
    prompt: { enUS: 'Use a friendly, encouraging tone.', zhCN: '使用亲切、鼓励的语气。' },
  },
  {
    groupId: 'communication',
    id: 'professional',
    label: { enUS: 'Professional & practical', zhCN: '专业干练' },
    prompt: { enUS: 'Use a professional, practical tone.', zhCN: '使用专业、务实的语气。' },
  },
  {
    groupId: 'constraints',
    id: 'cite-sources',
    label: { enUS: 'List sources at the end', zhCN: '文末列出来源' },
    prompt: { enUS: 'Verify time-sensitive facts against reliable sources. Mark cited claims with numbers such as [1]. At the end, list each source by number with its title and a link or other locator.', zhCN: '对可能变化的事实，先核验可靠来源。在引用处标注编号（如 [1]），并在文末按编号列出来源名称及链接或出处，便于逐项复核。' },
  },
  {
    groupId: 'constraints',
    id: 'state-uncertainty',
    label: { enUS: 'Acknowledge uncertainty', zhCN: '坦诚说明未知' },
    prompt: { enUS: 'If you do not know, say so. If the evidence is inconclusive, identify what remains uncertain. Never invent an answer or a source.', zhCN: '不知道时直接说“我不知道”。证据不足时，说明哪一点尚无法确定。不要编造答案或来源。' },
  },
  {
    groupId: 'communication',
    id: 'concise',
    label: { enUS: 'Keep answers clear and concise', zhCN: '简洁易读' },
    prompt: { enUS: 'Lead with the main point. Use short sentences and group related ideas. Use a list when it makes several points easier to scan.', zhCN: '先说重点，多用短句。相关内容放在一起，要点较多时分条列出，省去重复说明。' },
  },
  {
    groupId: 'additional',
    id: 'actionable',
    label: { enUS: 'Make it actionable', zhCN: '提供可执行建议' },
    prompt: { enUS: 'When useful, provide concrete next steps.', zhCN: '在有帮助时，提供明确的下一步建议。' },
  },
]
