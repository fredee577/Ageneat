import type { AgentId } from '../domain/agent'
import type { ScanResourceKind } from './scan-result'

interface ResourcePolicyAction {
  scan?: boolean
  // 入库与原生管理权限独立。 / Import and native management are independent.
  import?: boolean
  access?: 'managed' | 'readOnly'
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
  // 内置只读限制不能被用户解除。 / Users cannot relax built-in read-only restrictions.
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
  import: boolean
  access: 'managed' | 'readOnly'
  scan: boolean
}
