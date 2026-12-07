import type { ApiModelMetadata } from '../../contracts/api-key-registry'
import { findModel, findModelCategory } from './models'

export function resolveModelInfo(providerId: string | undefined, modelId: string, fetched?: ApiModelMetadata, serviceId?: string) {
  const definition = providerId ? findModel(providerId, modelId, serviceId) : undefined
  const category = definition && findModelCategory(definition.category)
  const metadata: ApiModelMetadata = {
    inputModalities: definition?.inputModalities,
    outputModalities: definition?.outputModalities,
    contextWindow: definition?.parameters?.contextWindow,
    maxOutputTokens: definition?.parameters?.maxOutputTokens,
    effortLevels: fetched?.reasoning === false ? undefined : definition?.capabilityOptions?.reasoning?.effortLevels,
  }
  // 仅缺失字段回退；false、0 和空数组均保留 API 的明确结果。 / Fall back only for missing fields; preserve explicit false, zero and empty arrays.
  for (const [key, value] of Object.entries(fetched ?? {})) {
    if (value !== undefined && value !== null) Object.assign(metadata, { [key]: value })
  }
  const capabilities = (category?.capabilities ?? []).filter(value => definition?.capabilities?.includes(value) && (value !== 'reasoning' || fetched?.reasoning !== false))
  if (fetched?.reasoning === true && !capabilities.includes('reasoning')) capabilities.push('reasoning')
  return { metadata, capabilities, category: category?.label }
}
