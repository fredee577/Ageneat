import type { PresetDefinition } from './preset'

export type LibraryResourceKind = 'instruction' | 'skill' | 'plugin' | 'mcp' | 'preset'

export interface SkillMetrics {
  skillTotalBytes: number
  preloadBytes: number
  fullLoadBytes: number
  extraFileCount: number
}

export interface LibraryResource {
  id: string
  disabled?: boolean
  scope?: 'user' | 'project'
  kind: LibraryResourceKind
  name: string
  description: string
  path: string
  tags: string[]
  estimatedTokens: number
  version?: string
  skillMetrics?: SkillMetrics
  preset?: PresetDefinition
  checksum?: string
}

export interface LibraryCatalog {
  resources: LibraryResource[]
  unavailableCount: number
}
