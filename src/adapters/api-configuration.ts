import { findModel, modelProtocolOverride } from '../domain/providers/models'
import { findApiService, type ApiProtocol, type ApiServicePreset } from '../domain/providers/catalog'
import type { ApiConfigurationAdapter, ApiConfigurationInput } from '../contracts/api-configuration'

export interface ApiIntegration {
  agentId: string
  supportedProtocols: string[]
  services: Record<string, { defaultModel: string; roles: Record<string, string> }>
}

// 只选择双方原生支持的协议，不进行格式转换。 / Select shared native protocols without conversion.
export function selectApiProtocol(protocols: string[], endpoints: ApiServicePreset['endpoints'], modelProtocols: (readonly ApiProtocol[] | undefined)[] = []): ApiProtocol {
  const protocol = protocols.find(value => Object.hasOwn(endpoints, value) && endpoints[value as ApiProtocol]?.baseUrl && modelProtocols.every(allowed => !allowed || allowed.includes(value as ApiProtocol)))
  if (!protocol) throw new Error('unsupported')
  return protocol as ApiProtocol
}

export function createApiConfigurationAdapter(agentId: string, projectSupported: boolean, integration: ApiIntegration): ApiConfigurationAdapter {
  return { supportedScopes: projectSupported ? ['user', 'project'] : ['user'], resolve(input: ApiConfigurationInput) {
    const preset = integration.services[input.serviceId]
    const service = findApiService(input.serviceId)
    if (input.agentId !== agentId || integration.agentId !== agentId || !service || !preset || (input.scope !== 'user' && input.scope !== 'project') || (input.scope === 'project' && (!projectSupported || !input.projectPath))) throw new Error('unsupported')
    if (!input.resourceId.startsWith('apiKey/')) throw new Error('invalidRequest')
    const roles = { ...preset.roles, ...input.roles }
    if (Object.keys(roles).some(role => !(role in preset.roles))) throw new Error('invalidRequest')
    const model = input.model ?? preset.defaultModel
    if ([model, ...Object.values(roles)].some(value => !value.trim() || value.length > 256 || /[\u0000-\u001f\u007f]/u.test(value))) throw new Error('invalidRequest')
    const restrictions = [model, ...Object.values(roles)].map(id => modelProtocolOverride(findModel(service.providerId, id), service.id))
    return { ...input, protocol: selectApiProtocol(integration.supportedProtocols, service.endpoints, restrictions), model, roles }
  } }
}
