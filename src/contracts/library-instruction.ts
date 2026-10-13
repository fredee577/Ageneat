export interface InstructionDocument { body: string; tags: string[]; checksum: string }
export interface SaveInstructionRequest {
  resourceId: string
  path: string
  expectedChecksum: string
  // 省略的字段保持磁盘原值。 / Omitted fields retain their stored values.
  body?: string
  tags?: string[]
}
