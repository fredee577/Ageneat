// 工具清单仅保存展示信息；未获取时字段省略。 / Display-only summaries; omitted until fetched.
export interface McpToolsCatalog { tools: { name: string; description?: string }[]; fetchedAt: string }
export interface InstructionDocument { toolsCatalog?: McpToolsCatalog; body: string; name?: string; description?: string; tags: string[]; checksum: string }
export interface SaveInstructionRequest {
  resourceId: string
  path: string
  expectedChecksum: string
  // 省略的字段保持磁盘原值。 / Omitted fields retain their stored values.
  // Instruction 保存描述，MCP 将此字段保存为独立备注。 / Instructions store descriptions; MCP stores this field as a separate note.
  name?: string
  description?: string
  body?: string
  tags?: string[]
}

export interface ReferencingPreset { resourceId: string; name: string; checksum: string }
export interface InstructionDeletePreview { checksum: string; presets: ReferencingPreset[] }
export type DeleteInstructionRequest = Pick<SaveInstructionRequest, 'resourceId' | 'path' | 'expectedChecksum'> & { expectedPresets: ReferencingPreset[] }

export interface CreateInstructionRequest { name: string; description: string; tags: string[]; body: string }

export interface McpImportInspection { name: string | null; transport: 'stdio' | 'http' | 'streamableHttp' | 'sse' }
