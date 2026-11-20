// 保存展示摘要及完整工具 JSON 的 UTF-8 字节数；未获取时省略。 / Store display summaries and full tool JSON UTF-8 byte size; omit until fetched.
export interface McpToolsCatalog { tools: { name: string; description?: string; sizeBytes: number }[]; fetchedAt: string }
export interface InstructionDocument { toolsCatalog?: McpToolsCatalog; body: string; name?: string; note?: string; tags: string[]; checksum: string }
export interface SaveInstructionRequest {
  resourceId: string
  path: string
  expectedChecksum: string
  // 省略的字段保持磁盘原值。 / Omitted fields retain their stored values.
  name?: string
  note?: string
  body?: string
  tags?: string[]
}

export interface ReferencingPreset { resourceId: string; name: string; checksum: string }
export interface InstructionDeletePreview { checksum: string; presets: ReferencingPreset[] }
export type DeleteInstructionRequest = Pick<SaveInstructionRequest, 'resourceId' | 'path' | 'expectedChecksum'> & { expectedPresets: ReferencingPreset[] }

export interface CreateInstructionRequest { name: string; note: string; tags: string[]; body: string }

export interface McpImportInspection { name: string | null; transport: 'stdio' | 'http' | 'streamableHttp' | 'sse' }
