import { newInstructionGroupOrder, newInstructionGroupHeadings, type NewInstructionLanguage, type NewInstructionPreset } from '../domain/new-instruction-preset'

export interface NewInstructionComposition {
  blocks: { id: string, text: string }[]
  content: string
}

export function composeNewInstruction(language: NewInstructionLanguage, presets: readonly NewInstructionPreset[], displayLocale: 'zhCN' | 'enUS' = 'enUS'): NewInstructionComposition {
  const locale = language === 'followUser' ? displayLocale : language
  const languageBlock = language === 'followUser'
    ? locale === 'zhCN' ? '使用我当前提问的语言回复。' : 'Reply in the language of my current question.'
    : locale === 'zhCN' ? '默认使用中文回复。' : 'Reply in English by default.'
  // 同批 Agent 共用正文，标题不绑定原生文件名。 / Shared content uses an agent-independent heading.
  const blocks = [
    { id: 'title', text: '# User scope Instructions' },
    { id: 'language-heading', text: locale === 'zhCN' ? '\n## 回复语言' : '\n## Reply language' },
    { id: `language:${language}`, text: languageBlock },
  ]
  for (const groupId of newInstructionGroupOrder) {
    const groupPresets = presets.filter((preset) => preset.groupId === groupId)
    if (groupPresets.length === 0) continue
    blocks.push({ id: `group:${groupId}`, text: `\n## ${newInstructionGroupHeadings[groupId][locale]}` })
    blocks.push(...groupPresets.map((preset) => ({ id: preset.id, text: `- ${preset.prompt[locale]}` })))
  }
  return { blocks, content: blocks.map((block) => block.text).join('\n') }
}
