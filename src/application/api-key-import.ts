import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import type { ApiKeyCreated, CreateManualApiKeyRequest, FetchApiModelsRequest, ApiModel } from '../contracts/api-key-registry'
import { apiProviders, findApiService } from '../domain/providers/catalog'

export interface ApiKeyImportServices {
  readValue?(recordId: string): Promise<GatewayResult<string>>
  keyExists?(value: string): Promise<GatewayResult<boolean>>
  save(request: CreateManualApiKeyRequest): Promise<GatewayResult<ApiKeyCreated>>
  fetchModels(request: FetchApiModelsRequest): Promise<GatewayResult<ApiModel[]>>
  openUrl(url: string): Promise<void>
}
const invalid = { ok: false, error: { code: 'invalidRequest', params: {} } } as const
export function createApiKeyImportServices(gateway: Pick<NativeGateway, 'createManualApiKey' | 'fetchApiModels' | 'apiKeyExists' | 'readApiKeyValue'>, openUrl: (url: string) => Promise<void>): ApiKeyImportServices {
  return {
    openUrl,
    async readValue(recordId) {
      if (!recordId || !gateway.readApiKeyValue) return invalid
      try { return await gateway.readApiKeyValue(recordId) }
      catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
    async keyExists(value) {
      if (!value.trim()) return { ok: true, value: false }
      if (!gateway.apiKeyExists) return invalid
      try { return await gateway.apiKeyExists(value.trim()) }
      catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
    async save(request) {
      const service = findApiService(request.serviceId)
      if (!service || service.providerId !== request.providerId || !request.value.trim()) return invalid
      const provider = apiProviders.find(provider => provider.id === service.providerId)!
      try {
        return await gateway.createManualApiKey!({ ...request, displayName: request.displayName.trim() || provider.name, note: request.note.trim(), value: request.value.trim() })
      } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
    async fetchModels(request) {
      if (!findApiService(request.serviceId) || !request.value.trim()) return invalid
      try { return await gateway.fetchApiModels!({ ...request, value: request.value.trim() }) }
      catch { return { ok: false, error: { code: 'operationFailed', params: { reason: 'network' } } } }
    },
  }
}
