import catalog from './catalog.json'

export type ApiCapability = 'chat' | 'reasoning' | 'vision' | 'toolCalling' | 'webSearch' | 'imageGeneration' | 'speechSynthesis'
export interface ApiProvider { id: string; name: string; websiteUrl: string; logo: string }
export interface ApiServicePreset {
  id: string
  providerId: string
  plan: 'payAsYouGo' | 'codingPlan'
  region: 'china' | 'global' | null
  platformUrl: string
  baseUrl: string
  protocol: 'openaiChat'
  endpoints: { responses: string; anthropicMessages: string }
  modelsUrl: string
  // 服务支持的能力，不代表当前凭据已获授权。 / Service capabilities do not assert credential entitlement.
  capabilities: ApiCapability[]
  documentationUrl: string
}
export const apiProviders = catalog.providers as ApiProvider[]
export const apiServices = catalog.services as ApiServicePreset[]
export const findApiService = (id: string) => apiServices.find(service => service.id === id)
export function selectApiService(providerId: string, plan?: string, region?: string | null) {
  const services = apiServices.filter(service => service.providerId === providerId)
  return services.find(service => service.plan === plan && service.region === region)
    ?? services.find(service => service.plan === plan)
    ?? services[0]
}
