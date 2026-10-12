export interface CreateManualApiKeyRequest {
  providerId: string
  value: string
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
  origin: 'manual'
  providerId: string
  recordId: string
  // Registry 直接保存明文。 / Registry stores the plaintext value directly.
  value: string
  usages: ApiKeyUsage[]
}

export interface ApiKeySummary { recordId: string; displayName: string }
