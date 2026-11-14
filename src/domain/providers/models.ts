import categories from './model-category-rules.json'
import catalog from './model-catalog.json'
import type { ApiProtocol } from './catalog'

export type ModelModality = 'text' | 'image' | 'audio' | 'video'
export type ModelCapability = 'chat' | 'reasoning' | 'toolCalling'
export type ModelParameter = 'contextWindow' | 'maxOutputTokens'
export interface ModelCategory {
  label: string
  inputModalities: ModelModality[]
  outputModalities: ModelModality[]
  capabilities: ModelCapability[]
  parameters: ModelParameter[]
}
export interface ModelDefinition {
  category: 'language'
  inputModalities?: ModelModality[]
  outputModalities?: ModelModality[]
  capabilities?: ModelCapability[]
  parameters?: Partial<Record<ModelParameter, number>>
  // 只有明确例外才限制协议；缺省继承服务，不代表已验证。 / Only explicit exceptions restrict protocols; inheritance is not verification.
  protocolOverrides?: Record<string, { supportedProtocols: ApiProtocol[] }>
  sources: string[]
  verifiedAt: string
}

export const modelCategories = categories.modelCategories as Record<string, ModelCategory | Record<string, never>>
export const modelCatalog = catalog as { providers: Record<string, { models: Record<string, ModelDefinition> }> }
export function findModel(providerId: string, modelId: string): ModelDefinition | undefined {
  const models = Object.hasOwn(modelCatalog.providers, providerId) ? modelCatalog.providers[providerId]?.models : undefined
  return models && Object.hasOwn(models, modelId) ? models[modelId] : undefined
}
export function findModelCategory(id: string): ModelCategory | undefined {
  const category = Object.hasOwn(modelCategories, id) ? modelCategories[id] : undefined
  return category && Array.isArray(category.capabilities) ? category as ModelCategory : undefined
}
export function modelProtocolOverride(model: ModelDefinition | undefined, serviceId: string): ApiProtocol[] | undefined {
  return model?.protocolOverrides && Object.hasOwn(model.protocolOverrides, serviceId)
    ? model.protocolOverrides[serviceId]?.supportedProtocols : undefined
}
