import type { NativeSkillOrganizeCandidate } from './skill-organize'
import type { NativeMcpOrganizeCandidate, NativePluginOrganizeCandidate, NativeApiKeyOrganizeCandidate } from './resource-organize'

/** 仅新增入库，不携带备份或来源写入。 / Insert-only import without backup or source writes. */
export type LibraryOnlyRequest =
  | { kind: 'skill'; candidate: Pick<NativeSkillOrganizeCandidate, 'agentId' | 'originalPath' | 'expectedEntryType'> }
  | { kind: 'mcp'; candidate: NativeMcpOrganizeCandidate }
  | { kind: 'plugin'; candidate: NativePluginOrganizeCandidate }
  | { kind: 'apiKey'; candidate: NativeApiKeyOrganizeCandidate }
