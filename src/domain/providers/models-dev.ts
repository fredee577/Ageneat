import type { ModelDefinition, ModelModality, ReasoningEffort, ReasoningOptions } from './models'

const object = (value: unknown): Record<string, unknown> | undefined => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const modalities = ['text', 'image', 'audio', 'video'] as const
const efforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
function knownStrings<T extends string>(value: unknown, allowed: readonly T[]): T[] | undefined {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is T => typeof item === 'string' && allowed.includes(item as T)))] : undefined
}
const limit = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 100_000_000 ? value : undefined

export function normalizeModelsDevModel(value: unknown): ModelDefinition | undefined {
  const model = object(value)
  if (!model || typeof model.id !== 'string') return undefined
  const modes = object(model.modalities)
  const output = knownStrings<ModelModality>(modes?.output, modalities)
  // 目录完整保留，当前界面只接入语言模型；分类/生图不能伪装成聊天。 / Keep the full snapshot; expose only language models to current chat flows.
  if ((model.type !== undefined && model.type !== 'chat') || !output?.includes('text') || output.some(mode => mode === 'image' || mode === 'video')) return undefined
  const parameters = object(model.limit)
  const reasoning: ReasoningOptions = {}
  if (model.reasoning === true && Array.isArray(model.reasoning_options)) {
    const options = model.reasoning_options.map(object).filter(item => item !== undefined)
    const effort = options.find(item => item.type === 'effort')
    reasoning.effortLevels = knownStrings<ReasoningEffort>(effort?.values, efforts)
    if (options.some(item => item.type === 'toggle') || reasoning.effortLevels?.includes('none')) reasoning.canDisable = true
    // 未声明关闭能力或默认档位时保持未知，不由缺失字段推断。 / Missing toggle/default metadata stays unknown.
  }
  return {
    category: 'language',
    releaseDate: typeof model.release_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(model.release_date) && !Number.isNaN(Date.parse(model.release_date)) ? model.release_date : undefined,
    inputModalities: knownStrings<ModelModality>(modes?.input, modalities),
    outputModalities: output,
    capabilities: ['chat', ...(model.reasoning === true ? ['reasoning' as const] : []), ...(model.tool_call === true ? ['toolCalling' as const] : [])],
    parameters: { contextWindow: limit(parameters?.context), maxOutputTokens: limit(parameters?.output) },
    capabilityOptions: model.reasoning === true ? { reasoning } : undefined,
    sources: ['https://models.dev/api.json?type=all'],
    verifiedAt: typeof model.last_updated === 'string' ? model.last_updated : '',
  }
}
