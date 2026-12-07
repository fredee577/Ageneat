import catalog from './provider-catalog.json'

export type ApiProtocol = 'openaiChat' | 'openaiResponses' | 'anthropicMessages'
export interface ApiProvider { id: string; name: string; websiteUrl: string; logo: string }
export interface ApiServicePreset {
  id: string
  providerId: string
  modelsDevProvider: string
  plan: 'payAsYouGo' | 'codingPlan'
  region: 'china' | 'global'
  platformUrl: string
  endpoints: Partial<Record<ApiProtocol, { baseUrl: string }>>
  modelListFormat?: 'anthropic' | 'google' | 'dashscope'
  modelListAuth?: 'apiKey' | 'googleKey'
  modelListHeaders?: Record<string, string>
  modelDetailsUrl?: string
  // 缺省表示无确认的列表接口，配置时手填型号。 / Omitted when model discovery is undocumented; enter model IDs manually.
  modelsUrl?: string
  documentationUrl: string
}
export const apiProviders = catalog.providers as ApiProvider[]
export const apiServices = catalog.services as ApiServicePreset[]
export const findApiService = (id: string) => apiServices.find(service => service.id === id)
export function selectApiService(providerId: string, plan?: string, region?: string) {
  const services = apiServices.filter(service => service.providerId === providerId)
  return services.find(service => service.plan === plan && service.region === region)
    ?? services.find(service => service.plan === plan)
    ?? services[0]
}
