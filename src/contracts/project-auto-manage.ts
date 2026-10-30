import type { AgentId } from '../domain/agent'
import type { ExistingResourceDraft } from './project-existing'
export interface AutoManageRequest { path: string; agentId: AgentId; candidates: AutoManageCandidate[] }

// Plugin 仅扩展自动纳管契约，不进入已有资源编辑草稿。 / Extend adoption only, not existing-resource edit drafts.
export type AutoManageCandidate = ExistingResourceDraft | (Omit<ExistingResourceDraft, 'kind'> & { kind: 'plugin' })
