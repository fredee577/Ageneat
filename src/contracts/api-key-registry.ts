export interface CreateManualApiKeyRequest {
  providerId: string
  value: string
}

export interface ApiKeySecretRef {
  account: string
  service: string
  store: 'macosKeychain'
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
  origin: 'manual' | 'scanned'
  providerId: string
  recordId: string
  secretRef: ApiKeySecretRef
  usages: ApiKeyUsage[]
}
