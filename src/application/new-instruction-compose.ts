import { newInstructionGroupHeadings, type NewInstructionLanguage, type NewInstructionPreset } from '../domain/new-instruction-preset'

export interface NewInstructionComposition {
  blocks: { id: string, text: string }[]
  content: string
}

export function composeNewInstruction(language: NewInstructionLanguage, presets: readonly NewInstructionPreset[], fileName = 'instruction.md'): NewInstructionComposition {
  const locale = language === 'zhCN' ? 'zhCN' : 'enUS'
  const languageBlock = language === 'followUser'
    ? locale === 'zhCN' ? '请使用用户使用的语言进行交流。' : 'Respond in the language used by the user.'
    : locale === 'zhCN' ? '所有交流必须使用中文。' : 'All communication must be in English.'
  const groupOrder = { communication: 0, constraints: 1, additional: 2 }
  const orderedPresets = [...presets].sort((left, right) => groupOrder[left.groupId] - groupOrder[right.groupId])
  // 一级标题固定在首行，标识本次生成的目标原生 Instruction 文件。 / The leading H1 identifies the native Instruction file being generated.
  const blocks = [
    { id: 'target-file', text: `# ${fileName}` },
    { id: 'language-heading', text: '\n## Communication language' },
    { id: `language:${language}`, text: languageBlock },
  ]
  for (const groupId of ['communication', 'constraints', 'additional'] as const) {
    const groupPresets = orderedPresets.filter((preset) => preset.groupId === groupId)
    if (groupPresets.length === 0) continue
    blocks.push({ id: `group:${groupId}`, text: `\n## ${newInstructionGroupHeadings[groupId][locale]}` })
    blocks.push(...groupPresets.map((preset) => ({ id: preset.id, text: `- ${preset.prompt[locale]}` })))
  }
  return { blocks, content: blocks.map((block) => block.text).join('\n') }
}
