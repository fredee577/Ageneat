import type { AgentId } from '../domain/agent'
import type { ScanResourceKind } from './scan-result'

interface ResourcePolicyAction {
  scan?: boolean
  // 同时约束整理、入库和初始化 Lock 登记。 / Gates organization, import and initial lock adoption together.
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
  // 内置优先规则，仍可被用户规则覆盖。 / Highest built-in priority, still overridden by user rules.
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
