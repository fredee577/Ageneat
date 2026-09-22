import type { AgentId } from '../domain/agent'
import type { ScanResourceKind } from './scan-result'

export interface ResourcePolicyRule {
  agentId: AgentId
  kind?: ScanResourceKind
  resourceId?: string
  scanIgnore?: boolean
  organizeProtected?: boolean
}

export interface ResourcePolicy {
  rules: ResourcePolicyRule[]
}

export interface ResourcePolicies {
  builtIn: ResourcePolicy
  user: ResourcePolicy
}

export interface ResolvedResourcePolicy {
  organizeProtected: boolean
  scanIgnore: boolean
}
