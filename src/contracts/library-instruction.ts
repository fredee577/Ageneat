export interface InstructionDocument { body: string; name?: string; description?: string; tags: string[]; checksum: string }
export interface SaveInstructionRequest {
  resourceId: string
  path: string
  expectedChecksum: string
  // 省略的字段保持磁盘原值。 / Omitted fields retain their stored values.
  // 仅 Library Instruction 支持单独编辑描述。 / Only Library Instructions support description edits.
  name?: string
  description?: string
  body?: string
  tags?: string[]
}

export interface ReferencingPreset { resourceId: string; name: string; checksum: string }
export interface InstructionDeletePreview { checksum: string; presets: ReferencingPreset[] }
export type DeleteInstructionRequest = Pick<SaveInstructionRequest, 'resourceId' | 'path' | 'expectedChecksum'> & { expectedPresets: ReferencingPreset[] }

export interface CreateInstructionRequest { name: string; description: string; tags: string[]; body: string }
