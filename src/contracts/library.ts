import type { PresetDefinition } from './preset'

export type LibraryResourceKind = 'instruction' | 'skill' | 'plugin' | 'mcp' | 'preset'

// Overview 只需要展示指标；链接不统计总大小。 / Links omit total size in Overview metrics.
export interface SkillDisplayMetrics { skillTotalBytes?: number; preloadBytes: number }

export interface SkillMetrics {
  skillTotalBytes: number
  preloadBytes: number
  fullLoadBytes: number
  extraFileCount: number
}

export interface ResourceSource {
  method?: 'local' | 'github' | 'npx'
  observedPath?: string
  discoveredBy?: string
  archivePath?: string
  sourceUrl?: string
  skillName?: string
  repository?: { ref?: { type: 'branch' | 'tag'; name: string }; provider: string; url: string; path: string; commitSha?: string; verification: 'verified' | 'detected' }
}
export interface LibraryResource {
  note?: string
  // 仅控制候选列表可见性，不参与资源校验。 / Visibility only; excluded from resource validation.
  archivedAt?: string
  // 轻量发现的身份匹配，不表示内容一致；仅用于 Overview。 / Identity match only, not content equality; Overview-only.
  discovery?: { managed: boolean; status: 'inLibrary' | 'notInLibrary'; resolvedPath?: string }
  source?: ResourceSource
  // 当前配置的实际路径，仅供预览，不持久化。 / Actual configuration paths for previews only; never persisted.
  previewPath?: string
  previewTarget?: string
  access?: 'managed' | 'readOnly'
  // 配置编辑与 Preset 共用的原生完整标识，不持久化。 / Native full identity shared by configuration editing and presets, never persisted.
  pluginIdentifier?: string
  id: string
  // 原生 Instruction 展示状态，不写入 Library 或 Lock。 / Native Instruction display state, never persisted to Library or Lock.
  instructionFile?: { empty: boolean }
  disabled?: boolean
  // 当前目标偏离 Lock 基线；仅用于配置视图，不持久化至 Library。 / Target differs from its lock baseline; view-only, never stored in Library.
  modified?: boolean
  skillDisplayMetrics?: SkillDisplayMetrics
  skillMode?: import('./project-write').SkillWriteMode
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

export interface LibraryReadIssue { kind: LibraryResourceKind; name: string; path: string; reason: string; field?: string | null }

export interface LibraryCatalog {
  issues?: LibraryReadIssue[]
  archive?: import('./library-archive').LibraryArchive
  resources: LibraryResource[]
  unavailableCount: number
}

export interface LibraryFileNode {
  name: string
  kind: 'file' | 'directory' | 'symlink'
  children: LibraryFileNode[]
}

export interface SaveLibraryTagsRequest {
  resourceId: string
  path: string
  expectedTags: string[]
  tags: string[]
}

export interface LibraryTree {
  resource: LibraryResource
  nodes: LibraryFileNode[]
}

export interface SaveLibraryNoteRequest { resourceId: string; path: string; expectedNote: string; note: string }
