import type { PresetDefinition } from './preset'

export type LibraryResourceKind = 'instruction' | 'skill' | 'plugin' | 'mcp' | 'preset'

export interface LibraryResource {
  id: string
  kind: LibraryResourceKind
  name: string
  description: string
  path: string
  tags: string[]
  estimatedTokens: number
  version?: string
  preset?: PresetDefinition
  checksum?: string
}

export interface LibraryCatalog {
  resources: LibraryResource[]
  unavailableCount: number
}
