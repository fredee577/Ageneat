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
    label: { enUS: 'Cite sources', zhCN: '事实来源' },
    prompt: { enUS: 'For factual claims that may change, verify reliable sources and cite them.', zhCN: '对于可能变化的事实，应核验可靠来源并给出引用。' },
  },
  {
    groupId: 'constraints',
    id: 'state-uncertainty',
    label: { enUS: 'State uncertainty', zhCN: '说明不确定性' },
    prompt: { enUS: 'Do not invent information. State uncertainty clearly when an answer is unknown.', zhCN: '不要编造信息；无法确定时，明确说明不确定性。' },
  },
  {
    groupId: 'additional',
    id: 'concise',
    label: { enUS: 'Keep it concise', zhCN: '保持简洁' },
    prompt: { enUS: 'Keep responses concise and focused on the user’s goal.', zhCN: '回答保持简洁，并聚焦用户目标。' },
  },
  {
    groupId: 'additional',
    id: 'actionable',
    label: { enUS: 'Make it actionable', zhCN: '提供可执行建议' },
    prompt: { enUS: 'When useful, provide concrete next steps.', zhCN: '在有帮助时，提供明确的下一步建议。' },
  },
]
