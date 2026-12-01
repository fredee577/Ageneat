import boundaries from './agent-boundaries.json'
import { findModel, modelProtocolOverride } from '../domain/providers/models'
import { findApiService, type ApiProtocol, type ApiServicePreset } from '../domain/providers/catalog'
import type { ApiConfigurationAdapter, ApiConfigurationInput } from '../contracts/api-configuration'

export interface ApiIntegration {
  agentId: string
  // 认证能力声明，不代表当前登录状态或已实现官方切换。 / Capabilities, not login state or implemented switching.
  supportedAuthModes: string[]
  displayNameRoles?: string[]
  supportsDefaultModel?: boolean
  supportsModelCatalog?: boolean
  // 仅指项目独立 API Key；false 表示继承用户配置。 / Project API key only; false inherits user configuration.
  project: { supportsAuthOverride: boolean }
  supportedProtocols: string[]
  services: Record<string, { defaultModel: string; supportsModelCatalog?: boolean; catalogModels?: string[]; roles: Record<string, string> }>
}

// 只选择双方原生支持的协议，不进行格式转换。 / Select shared native protocols without conversion.
export function selectApiProtocol(protocols: string[], endpoints: ApiServicePreset['endpoints'], modelProtocols: (readonly ApiProtocol[] | undefined)[] = []): ApiProtocol {
  const protocol = protocols.find(value => Object.hasOwn(endpoints, value) && endpoints[value as ApiProtocol]?.baseUrl && modelProtocols.every(allowed => !allowed || allowed.includes(value as ApiProtocol)))
  if (!protocol) throw new Error('unsupported')
  return protocol as ApiProtocol
}

export function createApiConfigurationAdapter(agentId: string, integration: ApiIntegration): ApiConfigurationAdapter {
  const projectSupported = integration.project.supportsAuthOverride
  const nativeRules = (boundaries as Record<string, { apiConfiguration?: { modelContextSuffix?: { minTokens: number; suffix: string } } }>)[agentId]?.apiConfiguration
  return { defaultDisplayName(serviceId, modelId) {
    const service = findApiService(serviceId)
    const rule = nativeRules?.modelContextSuffix
    const contextWindow = service && findModel(service.providerId, modelId)?.parameters?.contextWindow
    return rule && contextWindow && contextWindow >= rule.minTokens && !modelId.endsWith(rule.suffix) ? `${modelId}${rule.suffix}` : modelId
  }, setup: { supportsModelCatalog: integration.supportsModelCatalog, supportsDefaultModel: integration.supportsDefaultModel !== false, officialLogin: integration.supportedAuthModes.includes('officialLogin'), services: integration.services, displayNameRoles: integration.displayNameRoles ?? [] }, supportedScopes: projectSupported ? ['user', 'project'] : ['user'], resolve(input: ApiConfigurationInput) {
    const preset = integration.services[input.serviceId]
    const service = findApiService(input.serviceId)
    if (input.agentId !== agentId || integration.agentId !== agentId || !service || !preset || (input.scope !== 'user' && input.scope !== 'project') || (input.scope === 'project' && (!projectSupported || !input.projectPath))) throw new Error('unsupported')
    if (!input.resourceId.startsWith('apiKey/')) throw new Error('invalidRequest')
    const roles = { ...preset.roles, ...input.roles }
    if (Object.keys(roles).some(role => !(role in preset.roles))) throw new Error('invalidRequest')
    const model = input.model ?? preset.defaultModel
    if ([model, ...Object.values(roles)].some(value => !value.trim() || value.length > 256 || /[\u0000-\u001f\u007f]/u.test(value))) throw new Error('invalidRequest')
    const useCatalog = integration.supportsModelCatalog && preset.supportsModelCatalog !== false
    const catalogModels = useCatalog ? [...new Set(input.catalogModels ?? preset.catalogModels ?? [model])] : undefined
    if (catalogModels && (!catalogModels.includes(model) || catalogModels.some(id => !preset.catalogModels?.includes(id)))) throw new Error('invalidRequest')
    if (!useCatalog && input.catalogModels?.length) throw new Error('invalidRequest')
    const restrictions = [model, ...Object.values(roles), ...(catalogModels ?? [])].map(id => modelProtocolOverride(findModel(service.providerId, id), service.id))
    return { ...input, protocol: selectApiProtocol(integration.supportedProtocols, service.endpoints, restrictions), model, roles, ...(catalogModels ? { catalogModels } : {}) }
  } }
}
