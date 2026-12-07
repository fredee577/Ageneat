import categories from './model-category-rules.json'
import { apiProviders, apiServices } from './catalog'
import { normalizeModelsDevModel } from './models-dev'
import type { ApiProtocol } from './catalog'

export type ModelModality = 'text' | 'image' | 'audio' | 'video'
export type ModelCapability = 'chat' | 'reasoning' | 'toolCalling'
export type ModelParameter = 'contextWindow' | 'maxOutputTokens'
export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export interface ReasoningOptions {
  effortLevels?: ReasoningEffort[]
  defaultEffort?: ReasoningEffort
  canDisable?: boolean
  defaultEnabled?: boolean
}
export interface ReasoningOptionRules {
  effortLevels: ReasoningEffort[]
  defaultEffort: ReasoningEffort[]
  canDisable: boolean[]
  defaultEnabled: boolean[]
}
export interface ModelCategory {
  label: string
  inputModalities: ModelModality[]
  outputModalities: ModelModality[]
  capabilities: ModelCapability[]
  parameters: ModelParameter[]
  capabilityOptions?: { reasoning?: ReasoningOptionRules }
}
export interface ModelDefinition {
  category: 'language'
  // 模型发布日期，不是资料更新时间。 / Model release date, not metadata update time.
  releaseDate?: string
  inputModalities?: ModelModality[]
  outputModalities?: ModelModality[]
  capabilities?: ModelCapability[]
  // 仅记录已确认选项；缺省不代表关闭或不支持，也不自动写入配置。 / Omission is unknown, not off or unsupported; never apply these options automatically.
  capabilityOptions?: { reasoning?: ReasoningOptions }
  parameters?: Partial<Record<ModelParameter, number>>
  // 只有明确例外才限制协议；缺省继承服务，不代表已验证。 / Only explicit exceptions restrict protocols; inheritance is not verification.
  protocolOverrides?: Record<string, { supportedProtocols: ApiProtocol[] }>
  notes?: string[]
  sources: string[]
  verifiedAt: string
}

export const modelCategories = categories.modelCategories as Record<string, ModelCategory | Record<string, never>>
export const modelCatalog: { providers: Record<string, { models: Record<string, ModelDefinition> }> } = { providers: Object.create(null) }
let serviceModels: Record<string, Record<string, ModelDefinition>> = Object.create(null)

// 启动前注入目录；精确匹配地区/套餐，不从其他服务借用同名模型。 / Hydrate before startup; never borrow models across regions or plans.
export function installModelsDevCatalog(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Models.dev catalog')
  const source = value as Record<string, unknown>
  const next: typeof serviceModels = Object.create(null)
  for (const service of apiServices) {
    const provider = Object.hasOwn(source, service.modelsDevProvider) ? source[service.modelsDevProvider] : undefined
    const raw = provider && typeof provider === 'object' ? (provider as { models?: unknown }).models : undefined
    const models: Record<string, ModelDefinition> = Object.create(null)
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [id, data] of Object.entries(raw)) {
        const model = normalizeModelsDevModel(data)
        if (model) models[id] = model
      }
    }
    next[service.id] = models
  }
  serviceModels = next
  for (const provider of apiProviders) {
    const service = apiServices.find(service => service.providerId === provider.id)
    modelCatalog.providers[provider.id] = { models: service ? next[service.id] : Object.create(null) }
  }
}
export function findModel(providerId: string, modelId: string, serviceId?: string): ModelDefinition | undefined {
  if (serviceId && !apiServices.some(service => service.id === serviceId && service.providerId === providerId)) return undefined
  const models = serviceId
    ? serviceModels[serviceId]
    : Object.hasOwn(modelCatalog.providers, providerId) ? modelCatalog.providers[providerId]?.models : undefined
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
