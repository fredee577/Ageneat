import type { AppError } from './app-error'
import type { AgentId } from '../domain/agent'
import type { ScanResourceKind } from './scan-result'

export interface OrganizeItem {
  itemId: string
  agentId: AgentId
  kind: ScanResourceKind
  sourcePath: string
  name?: string
}

export interface OrganizeIssue {
  phase: 'preflight' | 'backup' | 'execute' | 'completion'
  operation: string
  agentId?: AgentId
  kind?: ScanResourceKind
  itemId?: string
  sourcePath?: string
  targetPath?: string
  name?: string
  error: AppError
  effect: 'unchanged' | 'partial' | 'unknown'
}

export interface OrganizeItemOutcome extends OrganizeItem {
  status: 'done' | 'failed' | 'skipped'
}

/** 兼容原结果字段；仅整理流程消费问题与逐项结果。 / Preserve result fields; only organization consumes issues and item outcomes. */
export interface OrganizeReport {
  issues?: OrganizeIssue[]
  outcomes?: OrganizeItemOutcome[]
  blocked?: boolean
}

export function organizeItem(kind: ScanResourceKind, agentId: AgentId, sourcePath: string, name = ''): OrganizeItem {
  return { kind, agentId, sourcePath, name: name || undefined, itemId: JSON.stringify([kind, agentId, sourcePath, name]) }
}
