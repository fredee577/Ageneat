import { validateResourceText } from '../domain/resource-text'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import type { ApiKeyCreated, CreateManualApiKeyRequest, FetchApiModelsRequest, ApiModel } from '../contracts/api-key-registry'
import { apiProviders, findApiService } from '../domain/providers/catalog'

export interface ApiKeyImportServices {
  suggestName?(providerId: string): Promise<GatewayResult<string>>
  updateName?(recordId: string, name: string): Promise<GatewayResult<string>>
  updateNote?(recordId: string, note: string): Promise<GatewayResult<string>>
  readValue?(recordId: string): Promise<GatewayResult<string>>
  keyExists?(value: string): Promise<GatewayResult<boolean>>
  save(request: CreateManualApiKeyRequest): Promise<GatewayResult<ApiKeyCreated>>
  fetchModels(request: FetchApiModelsRequest): Promise<GatewayResult<ApiModel[]>>
  openUrl(url: string): Promise<void>
}
const invalid = { ok: false, error: { code: 'invalidRequest', params: {} } } as const

export function nextApiKeyDisplayName(providerName: string, existingNames: string[]) {
  // 名称忽略大小写，避免列表中出现视觉重复项。 / Compare names case-insensitively to avoid visually duplicated entries.
  const usedNames = new Set(existingNames.map(name => name.trim().toLocaleLowerCase()))
  for (let index = 1; ; index++) {
    const candidate = `${providerName}-${String(index).padStart(2, '0')}`
    if (!usedNames.has(candidate.toLocaleLowerCase())) return candidate
  }
}

export function createApiKeyImportServices(gateway: Pick<NativeGateway, 'createManualApiKey' | 'fetchApiModels' | 'apiKeyExists' | 'readApiKeyValue' | 'updateApiKeyNote' | 'updateApiKeyName' | 'listApiKeys'>, openUrl: (url: string) => Promise<void>): ApiKeyImportServices {
  return {
    openUrl,
    async suggestName(providerId) {
      const provider = apiProviders.find(item => item.id === providerId)
      if (!provider || !gateway.listApiKeys) return invalid
      try {
        const result = await gateway.listApiKeys()
        if (!result.ok) return result
        return { ok: true, value: nextApiKeyDisplayName(provider.name, result.value.map(entry => entry.displayName)) }
      } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
    async updateName(recordId, name) {
      const validation = validateResourceText('name', name)
      if (validation) return { ok: false, error: validation }
      name = name.trim()
      if (!recordId || !gateway.updateApiKeyName) return invalid
      try { return await gateway.updateApiKeyName(recordId, name) }
      catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
    async updateNote(recordId, note) {
      const validation = validateResourceText('note', note)
      if (validation) return { ok: false, error: validation }
      if (!recordId || !gateway.updateApiKeyNote) return invalid
      try { return await gateway.updateApiKeyNote(recordId, note.trim()) }
      catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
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
        const validation = validateResourceText('name', request.displayName || provider.name) ?? validateResourceText('note', request.note)
        if (validation) return { ok: false, error: validation }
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
