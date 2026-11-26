export type NewInstructionLanguage = 'followUser' | 'enUS' | 'zhCN'
export const newInstructionGroupOrder = ['communication', 'constraints', 'clarification', 'execution'] as const
export type NewInstructionGroupId = typeof newInstructionGroupOrder[number]

export interface NewInstructionPreset {
  groupId: NewInstructionGroupId
  id: string
  label: { enUS: string, zhCN: string }
  prompt: { enUS: string, zhCN: string }
}

export const newInstructionGroupHeadings = {
  communication: { enUS: 'Communication style', zhCN: '交流风格' },
  constraints: { enUS: 'Response guidelines', zhCN: '回复约束' },
  clarification: { enUS: 'When requirements are unclear', zhCN: '需求不清时' },
  execution: { enUS: 'Execution habits', zhCN: '执行习惯' },
}

export const newInstructionPresets: readonly NewInstructionPreset[] = [
  {
    groupId: 'communication',
    id: 'friendly',
    label: { enUS: 'Warm & encouraging', zhCN: '温和鼓励' },
    prompt: { enUS: 'Use a warm, encouraging tone.', zhCN: '使用温和、鼓励的语气。' },
  },
  {
    groupId: 'communication',
    id: 'professional',
    label: { enUS: 'Professional & practical', zhCN: '专业干练' },
    prompt: { enUS: 'Use a professional, practical tone. Avoid metaphors unless I ask for them.', zhCN: '使用专业、务实的语气。除非我主动要求，否则不用比喻。' },
  },
  {
    groupId: 'communication',
    id: 'casual',
    label: { enUS: 'Relaxed & casual', zhCN: '轻松随性' },
    prompt: { enUS: 'Speak naturally and casually, as a friend would. Use humor when it fits.', zhCN: '像朋友聊天一样自然、随和，适时用一点幽默。' },
  },
  {
    groupId: 'constraints',
    id: 'lead-with-conclusion',
    label: { enUS: 'Result first', zhCN: '结论先行' },
    prompt: { enUS: 'Start with the conclusion or result, then add necessary details.', zhCN: '先给结论或完成结果，再补充必要细节。' },
  },
  {
    groupId: 'constraints',
    id: 'concise',
    label: { enUS: 'Concise', zhCN: '极简易读' },
    prompt: { enUS: 'Keep only what is needed to understand the answer. Use short sentences and list distinct points. Avoid repetition and long explanations.', zhCN: '精简回答内容，只保留理解答案所需的关键信息。多用短句，多个要点分条列出，避免重复和大段说明。' },
  },
  {
    groupId: 'constraints',
    id: 'state-uncertainty',
    label: { enUS: 'Uncertainty flag', zhCN: '表明未知' },
    prompt: { enUS: 'Say “I don’t know” when you do not know. If evidence is insufficient, identify what remains uncertain. Never invent answers or sources.', zhCN: '不知道时直接说“我不知道”。证据不足时，指出具体哪一点无法确定。不要编造答案或来源。' },
  },
  {
    groupId: 'constraints',
    id: 'visualize',
    label: { enUS: 'Visual aids', zhCN: '信息可视化' },
    prompt: { enUS: 'When a visual helps, use tables for comparisons, charts for data, and Mermaid diagrams for processes or relationships. Keep visuals simple.', zhCN: '当图表能帮助理解时，用表格呈现对照，用图表展示数据，用 Mermaid 图说明流程或关系。图示保持简洁。' },
  },
  {
    groupId: 'constraints',
    id: 'key-locations',
    label: { enUS: 'Key locations', zhCN: '标出关键信息' },
    prompt: { enUS: 'List key file paths when files change. Include line numbers when needed to locate a specific change.', zhCN: '涉及文件改动时，列出关键文件路径。需要定位具体改动时，附上行号。' },
  },
  {
    groupId: 'constraints',
    id: 'cite-sources',
    label: { enUS: 'Inline citations', zhCN: '末尾附上引用来源' },
    prompt: { enUS: 'Verify time-sensitive facts against reliable sources. Number citations inline, such as [1], and list each source by number at the end with its name and a link or other locator.', zhCN: '对可能变化的事实，先核验可靠来源。在引用处标注 [1] 等编号，文末按编号列出来源名称及链接或出处，方便逐项复核。' },
  },
  {
    groupId: 'constraints',
    id: 'actionable',
    label: { enUS: 'Next steps', zhCN: '提供下一步建议' },
    prompt: { enUS: 'End with a concrete next step when it is clear and helps advance the task.', zhCN: '有明确且有助于推进任务的下一步时，在回复末尾给出具体建议。' },
  },
  {
    groupId: 'clarification',
    id: 'choose-best',
    label: { enUS: 'Best approach', zhCN: '为我选择最优解' },
    prompt: { enUS: 'For minor ambiguities, choose the approach that best fits the goals and constraints, and briefly state your assumptions. Ask me first if interpretations would change the deliverable.', zhCN: '遇到歧义，按最符合当前目标和约束的方案推进，并简要说明假设。若不同理解会改变交付结果，先问我。' },
  },
  {
    groupId: 'clarification',
    id: 'ask-first',
    label: { enUS: 'Pre-task queries', zhCN: '先沟通，确认后执行' },
    prompt: { enUS: 'When goals or requirements are unclear, ask the key questions that determine the direction. Start after confirmation.', zhCN: '目标或需求不清楚时，先问影响执行方向的关键问题。确认后再开始。' },
  },
  {
    groupId: 'clarification',
    id: 'discuss-details',
    label: { enUS: 'Detailed exploration', zhCN: '深度沟通，确认后执行' },
    prompt: { enUS: 'When requirements are unclear, discuss goals, scope, preferences, and delivery details with me. Ask follow-up questions until we agree, then start.', zhCN: '需求不清楚时，主动和我讨论目标、范围、偏好及交付细节。有疑点就继续追问，双方确认后再开始。' },
  },
  {
    groupId: 'execution',
    id: 'limit-scope',
    label: { enUS: 'Scope bounds', zhCN: '限制改动范围' },
    prompt: { enUS: 'Change only what the task requires. Flag unrelated issues separately and let me decide whether to address them.', zhCN: '只改动完成当前任务所需的部分。发现范围外的问题时，单独指出，交给我决定是否处理。' },
  },
  {
    groupId: 'execution',
    id: 'minimal-changes',
    label: { enUS: 'Minimal changes', zhCN: '最小化改动' },
    prompt: { enUS: 'Meet the requirements by reusing existing implementations where possible. Prefer simple, small changes that are easy to verify. Avoid unnecessary dependencies, abstractions, and configuration.', zhCN: '在满足需求的前提下，优先复用现有实现，选择简单、改动少且易验证的方案。避免引入不必要的依赖、抽象或配置。' },
  },
]

export function toggleInstructionPreset(selectedIds: readonly string[], preset: NewInstructionPreset): string[] {
  if (selectedIds.includes(preset.id)) return selectedIds.filter((id) => id !== preset.id)
  if (preset.groupId !== 'clarification') return [...selectedIds, preset.id]

  // Clarification allows at most one choice. / 需求不清时最多选择一项。
  const alternatives = newInstructionPresets.filter((option) => option.groupId === 'clarification')
  return [...selectedIds.filter((id) => !alternatives.some((option) => option.id === id)), preset.id]
}
