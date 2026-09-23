import type { AgentId } from '../domain/agent'
import type { ScanResourceKind } from './scan-result'

interface ResourcePolicyAction {
  scan?: boolean
  organize?: boolean
}

export interface GlobalResourcePolicyRule extends ResourcePolicyAction {
  kind: ScanResourceKind
  resourceId?: string
}

export interface AgentResourcePolicyRule extends ResourcePolicyAction {
  agentId: AgentId
  kind: ScanResourceKind
  resourceId?: string
}

export interface TopResourcePolicyRule extends ResourcePolicyAction {
  agentId: AgentId
  kind: ScanResourceKind
  resourceId: string
}

export interface UserResourcePolicyRule extends ResourcePolicyAction {
  agentId: AgentId
  kind: ScanResourceKind
}

export interface BuiltInResourcePolicy {
  topRules: TopResourcePolicyRule[]
  globalRules: GlobalResourcePolicyRule[]
  agentRules: AgentResourcePolicyRule[]
}

export interface UserResourcePolicy {
  rules: UserResourcePolicyRule[]
}

export interface ResourcePolicies {
  builtIn: BuiltInResourcePolicy
  user: UserResourcePolicy
}

export interface ResolvedResourcePolicy {
  organize: boolean
  scan: boolean
}
