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
// Fetch 返回的可选事实；缺失不等于不支持。 / Optional fetched facts; absence does not mean unsupported.
export interface ApiModelMetadata {
  maxInputTokens?: number; maxOutputTokens?: number; contextWindow?: number;
  inputModalities?: string[]; outputModalities?: string[]; generationMethods?: string[];
  reasoning?: boolean; effortLevels?: string[]; defaultEffort?: string; thinkingTypes?: string[];
  line?: string; lifecycle?: string; shutdownDate?: string; retiresAt?: string; ownedBy?: string; version?: string;
}
export interface ApiModel { id: string; name: string; metadata?: ApiModelMetadata }
