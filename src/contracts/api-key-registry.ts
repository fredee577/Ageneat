export interface CreateManualApiKeyRequest {
  providerId: string
  value: string
  serviceId: string
  displayName: string
  note: string
}

export interface ApiKeyUsage {
  agentId: string
  baseUrl: string | null
  envVar: string
  scope: 'user' | 'project'
  sourcePath: string
}

export interface ApiKeyRegistryEntry {
  displayName: string
  maskedValue: string
  serviceId: string
  note: string
  origin: 'manual'
  providerId: string
  recordId: string
  // Registry 直接保存明文。 / Registry stores the plaintext value directly.
  value: string
  usages: ApiKeyUsage[]
}

export interface ApiKeySummary { recordId: string; displayName: string; providerId: string; serviceId: string; maskedValue: string; note: string; usages: ApiKeyUsage[] }

export interface ApiKeyCreated { recordId: string; displayName: string; maskedValue: string }
export interface FetchApiModelsRequest { serviceId: string; value: string }
export interface ApiModel { id: string; name: string }
