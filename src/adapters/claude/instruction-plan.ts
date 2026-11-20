import { claudeRules, escapePathPattern } from '../agent-rules'
import type { InstructionSourceIntent, InstructionOrganizeSource } from '../../contracts/instruction-organize'

export function planInstructionSources(sources: readonly InstructionSourceIntent[]): InstructionOrganizeSource[] {
  const name = (source: InstructionSourceIntent, qualify: boolean) => {
    const relative = source.originalPath.replace(new RegExp(`^${escapePathPattern(source.sourceType === 'rule' ? claudeRules.instructionRoots[0] : claudeRules.scanRoot)}/`, 'u'), '')
    const parts = relative.split('/')
    const file = parts.pop() ?? 'instruction.md'
    const parent = qualify && parts.length ? `${parts.join('-')}-` : ''
    return `claude-${source.sourceType}-${parent}${file}`
  }
  const counts = new Map<string, number>()
  for (const source of sources) counts.set(name(source, false), (counts.get(name(source, false)) ?? 0) + 1)
  return sources.map((source) => ({
    ...source,
    moduleFileName: name(source, (counts.get(name(source, false)) ?? 0) > 1),
    removeSource: source.sourceType !== 'included',
    note: 'Imported from Claude during initialization. / 初始化时从 Claude 导入。',
  }))
}
