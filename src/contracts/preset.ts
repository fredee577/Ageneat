import type { ExecutableAgentId } from '../domain/agent'

export interface PresetResourceReference {
  resourceId: string
  order?: number
  version?: string
}

export interface PresetDefinition {
  resourceId: string
  type: 'preset'
  name: string
  description?: string
  agentId: ExecutableAgentId | 'all'
  resources: PresetResourceReference[]
}

export interface SavePresetRequest {
  preset: PresetDefinition
  // null 仅允许新建；更新必须匹配最近读取的实体哈希。 / Null is create-only; updates require the last-read entity hash.
  expectedChecksum: string | null
}

export interface UpdatePresetDetailsRequest {
  resourceId: string
  expectedChecksum: string
  name?: string
  description?: string
}
