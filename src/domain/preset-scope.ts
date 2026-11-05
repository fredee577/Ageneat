import type { PresetDefinition } from '../contracts/preset'
import type { AgentId } from './agent'

// 按引用判断，缺失的 Plugin 仍保持专属边界。 / Inspect references so missing plugins remain agent-specific.
export function presetAgent(preset: PresetDefinition): PresetDefinition['agentId'] {
  return preset.resources.some(reference => reference.resourceId.startsWith('plugin/')) ? preset.agentId : 'all'
}

export function presetSupportsAgent(preset: PresetDefinition, agentId: AgentId): boolean {
  return presetAgent(preset) === 'all' && !preset.resources.some(reference => reference.resourceId.startsWith('plugin/')) || presetAgent(preset) === agentId
}
