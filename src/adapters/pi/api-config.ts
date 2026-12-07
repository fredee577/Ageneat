import defaults from '../../domain/providers/integrations/pi.json'
import { createApiConfigurationAdapter } from '../api-configuration'
import { findApiService } from '../../domain/providers/catalog'
import { findModel } from '../../domain/providers/models'
import { resolveModelInfo } from '../../domain/providers/model-info'
import type { ApiConfigurationAdapter, InlineModelConfiguration } from '../../contracts/api-configuration'

const base = createApiConfigurationAdapter('piAgent', defaults)
const levels = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
const validLimit = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= 100_000_000

export const apiConfiguration: ApiConfigurationAdapter = { ...base, resolve(input) {
  const preset = defaults.services[input.serviceId as keyof typeof defaults.services]
  if (input.adaptationMode === 'official' && (!preset || !('officialCatalog' in preset))) throw new Error('unsupported')
  const request = base.resolve(input)
  if (input.nativeCatalogHash) {
    if (input.adaptationMode !== 'official') throw new Error('invalidRequest')
    return { ...request, inlineModels: undefined }
  }
  const providerId = findApiService(request.serviceId)!.providerId
  const inlineModels = (request.catalogModels ?? [request.model]).map(id => {
    const fetched = input.modelDetails?.find(model => model.id === id)
    const previous = input.previousInlineModels?.find(model => model.id === id)
    // 未重新 Fetch 的已存配置保留原资料；新结果只对缺失字段回退。 / Preserve saved metadata before refetch; new API data only falls back for missing fields.
    if (!input.modelDetails && previous) return { ...previous }
    const { metadata, capabilities } = resolveModelInfo(providerId, id, fetched?.metadata, request.serviceId)
    const definition = findModel(providerId, id, request.serviceId)
    const model: InlineModelConfiguration = { id }
    if (fetched?.name && fetched.name !== id) model.name = fetched.name
    for (const [source, target] of [['contextWindow', 'contextWindow'], ['maxOutputTokens', 'maxTokens']] as const) {
      const value = metadata[source]
      if (value !== undefined) {
        if (!validLimit(value)) throw new Error('invalidRequest')
        model[target] = value
      }
    }
    if (metadata.inputModalities !== undefined) model.input = metadata.inputModalities.filter((value): value is 'text' | 'image' => value === 'text' || value === 'image')
    const reasoning = metadata.reasoning ?? (definition?.capabilities ? capabilities.includes('reasoning') : undefined)
    if (reasoning !== undefined) model.reasoning = reasoning
    const canDisable = fetched?.metadata?.thinkingTypes !== undefined
      ? fetched.metadata.thinkingTypes.some(type => ['disabled', 'off', 'none'].includes(type))
      : definition?.capabilityOptions?.reasoning?.canDisable
    if (reasoning === true) {
      const map: InlineModelConfiguration['thinkingLevelMap'] = {}
      if (metadata.effortLevels !== undefined) {
        for (const level of levels) map[level] = metadata.effortLevels.includes(level) ? level : null
      }
      if (metadata.effortLevels?.includes('none') || canDisable === true) map.off = 'none'
      else if (canDisable === false) map.off = null
      if (Object.keys(map).length) model.thinkingLevelMap = map
    }
    if (input.adaptationMode === 'official' && (!model.contextWindow || !model.maxTokens || !model.input?.length)) throw new Error('catalogUnavailable')
    return model
  })
  return { ...request, inlineModels }
} }
