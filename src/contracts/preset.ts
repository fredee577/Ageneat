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
  // 应用预设时的 Skill 写入方式；未指定时沿用当前偏好。 / Skill modes for application; omitted entries use current preferences.
  skillModes?: Record<string, import('./project-write').SkillWriteMode>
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
