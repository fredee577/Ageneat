import type {
  AgentResourcePolicyRule,
  BuiltInResourcePolicy,
  GlobalResourcePolicyRule,
  ResourcePolicies,
  ResolvedResourcePolicy,
  TopResourcePolicyRule,
  UserResourcePolicy,
  UserResourcePolicyRule,
} from '../contracts/resource-policy'
import type { ScanReport, ScanResource, ScanResourceKind } from '../contracts/scan-result'
import type { SharedSkillScanReport } from '../contracts/shared-skill-source'
import { agentIds, type AgentId } from '../domain/agent'

const resourceKinds: readonly ScanResourceKind[] = ['instruction', 'skill', 'mcp', 'plugin']

export const emptyBuiltInResourcePolicy: BuiltInResourcePolicy = { topRules: [], globalRules: [], agentRules: [] }
export const emptyUserResourcePolicy: UserResourcePolicy = { rules: [] }
export const emptyResourcePolicies: ResourcePolicies = {
  builtIn: emptyBuiltInResourcePolicy,
  user: emptyUserResourcePolicy,
}

export function parseBuiltInResourcePolicy(value: unknown): BuiltInResourcePolicy {
  if (!isPolicyDocument(value)) return emptyBuiltInResourcePolicy
  return {
    topRules: parseRules(value.topRules, parseTopRule, topRuleKey),
    globalRules: parseRules(value.globalRules, parseGlobalRule, globalRuleKey),
    agentRules: parseRules(value.agentRules, parseAgentRule, agentRuleKey),
  }
}

export function parseUserResourcePolicy(value: unknown): UserResourcePolicy {
  if (!isPolicyDocument(value)) return emptyUserResourcePolicy
  return { rules: parseRules(value.rules, parseUserRule, userRuleKey) }
}

export function resolveResourcePolicy(
  target: { agentId: AgentId; kind: ScanResourceKind; resourceId?: string; scope?: 'project' | 'user' },
  policies: ResourcePolicies,
): ResolvedResourcePolicy {
  return {
    scan: resolveField('scan', target, policies),
    import: resolveField('import', target, policies),
    // 只读只保护用户级 MCP/Plugin；扫描及入库开关仍独立生效。 / Protect user MCP/plugins only; scan/import switches remain independent.
    access: target.scope !== 'project' && target.agentId !== 'agentsSharedSkills' && ['mcp', 'plugin'].includes(target.kind) && [...policies.builtIn.topRules, ...policies.builtIn.agentRules, ...policies.builtIn.globalRules, ...policies.user.rules].some(rule => matches(rule, target) && rule.access === 'readOnly') ? 'readOnly' : 'managed',
  }
}

export function isScanKindEnabled(agentId: AgentId, kind: ScanResourceKind, policies: ResourcePolicies): boolean {
  return resolveResourcePolicy({ agentId, kind }, policies).scan
}

// 完整统计要求类别和资源规则均允许扫描，并遵守覆盖优先级。 / Complete totals require category and resource scans, respecting policy precedence.
export function isScanKindFullyEnabled(agentId: AgentId, kind: ScanResourceKind, policies: ResourcePolicies): boolean {
  const rules = [...policies.builtIn.topRules, ...policies.builtIn.globalRules, ...policies.builtIn.agentRules, ...policies.user.rules]
  return isScanKindEnabled(agentId, kind, policies) && rules
    .filter(rule => rule.kind === kind && (!('agentId' in rule) || rule.agentId === agentId))
    .every(rule => resolveResourcePolicy({ agentId, kind, resourceId: 'resourceId' in rule ? rule.resourceId : undefined }, policies).scan)
}

export function filterScanDisabledReport(report: ScanReport, policies: ResourcePolicies): ScanReport {
  return { ...report, resources: report.resources.filter((resource) => resolveResourcePolicy(resourceTarget(report.agentId, resource), policies).scan) }
}

export function filterOrganizeDisabledReport(report: ScanReport, policies: ResourcePolicies): ScanReport {
  return { ...report, resources: report.resources.filter((resource) => canOrganizeResource(resourceTarget(report.agentId, resource), policies)) }
}

export function filterScanDisabledSharedSkillReport(report: SharedSkillScanReport, policies: ResourcePolicies): SharedSkillScanReport {
  return { ...report, resources: report.resources.filter((resource) => resolveResourcePolicy(resourceTarget(report.sourceId, resource), policies).scan) }
}

export function filterOrganizeDisabledSharedSkillReport(report: SharedSkillScanReport, policies: ResourcePolicies): SharedSkillScanReport {
  return { ...report, resources: report.resources.filter((resource) => canOrganizeResource(resourceTarget(report.sourceId, resource), policies)) }
}

function resolveField(
  field: 'scan' | 'import',
  target: { agentId: AgentId; kind: ScanResourceKind; resourceId?: string; scope?: 'project' | 'user' },
  policies: ResourcePolicies,
): boolean {
  return findField(policies.user.rules, field, target)
    ?? findField(policies.builtIn.topRules, field, target)
    ?? findField(policies.builtIn.agentRules, field, target)
    ?? findField(policies.builtIn.globalRules, field, target)
    ?? true
}

function findField(
  rules: readonly (GlobalResourcePolicyRule | AgentResourcePolicyRule | TopResourcePolicyRule | UserResourcePolicyRule)[],
  field: 'scan' | 'import',
  target: { agentId: AgentId; kind: ScanResourceKind; resourceId?: string },
): boolean | undefined {
  return rules
    .filter((rule) => matches(rule, target) && typeof rule[field] === 'boolean')
    .sort((left, right) => specificity(right) - specificity(left))
    .map((rule) => rule[field])
    .find((value): value is boolean => typeof value === 'boolean')
}

function matches(
  rule: GlobalResourcePolicyRule | AgentResourcePolicyRule | TopResourcePolicyRule | UserResourcePolicyRule,
  target: { agentId: AgentId; kind: ScanResourceKind; resourceId?: string },
): boolean {
  return rule.kind === target.kind
    && (!('agentId' in rule) || rule.agentId === target.agentId)
    && (!('resourceId' in rule) || rule.resourceId === undefined || rule.resourceId === target.resourceId)
}

function specificity(rule: GlobalResourcePolicyRule | AgentResourcePolicyRule | TopResourcePolicyRule | UserResourcePolicyRule): number {
  return Number('agentId' in rule) + Number('resourceId' in rule && rule.resourceId !== undefined)
}

function resourceTarget(agentId: AgentId, resource: ScanResource) {
  return { agentId, kind: resource.kind, resourceId: resource.id }
}

function parseTopRule(value: unknown): TopResourcePolicyRule | null {
  const rule = parseAgentRule(value)
  return rule?.resourceId ? { ...rule, resourceId: rule.resourceId } : null
}

function parseGlobalRule(value: unknown): GlobalResourcePolicyRule | null {
  const action = parseAction(value)
  if (!action || !isRecord(value) || !isResourceKind(value.kind) || value.agentId !== undefined) return null
  if (!isOptionalResourceId(value.resourceId)) return null
  return { kind: value.kind, ...(typeof value.resourceId === 'string' ? { resourceId: value.resourceId } : {}), ...action }
}

function parseAgentRule(value: unknown): AgentResourcePolicyRule | null {
  const action = parseAction(value)
  if (!action || !isRecord(value) || !isAgentId(value.agentId) || !isResourceKind(value.kind)) return null
  if (!isOptionalResourceId(value.resourceId)) return null
  return { agentId: value.agentId, kind: value.kind, ...(typeof value.resourceId === 'string' ? { resourceId: value.resourceId } : {}), ...action }
}

function parseUserRule(value: unknown): UserResourcePolicyRule | null {
  const rule = parseAgentRule(value)
  return rule && rule.resourceId === undefined ? rule : null
}

function parseAction(value: unknown): { scan?: boolean; import?: boolean; access?: 'managed' | 'readOnly' } | null {
  if (!isRecord(value)) return null
  if (value.scan !== undefined && typeof value.scan !== 'boolean') return null
  if (value.import !== undefined && typeof value.import !== 'boolean') return null
  if (value.access !== undefined && value.access !== 'managed' && value.access !== 'readOnly') return null
  if (value.scan === undefined && value.import === undefined && value.access === undefined) return null
  return {
    ...(typeof value.scan === 'boolean' ? { scan: value.scan } : {}),
    ...(typeof value.import === 'boolean' ? { import: value.import } : {}),
    ...(value.access === 'managed' || value.access === 'readOnly' ? { access: value.access } : {}),
  }
}

function parseRules<T>(value: unknown, parse: (value: unknown) => T | null, key: (rule: T) => string): T[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  return value.flatMap((candidate) => {
    const rule = parse(candidate)
    if (!rule || seen.has(key(rule))) return []
    seen.add(key(rule))
    return [rule]
  })
}

function topRuleKey(rule: TopResourcePolicyRule): string {
  return [rule.agentId, rule.kind, rule.resourceId].join('|')
}

function globalRuleKey(rule: GlobalResourcePolicyRule): string {
  return [rule.kind, rule.resourceId ?? ''].join('|')
}

function agentRuleKey(rule: AgentResourcePolicyRule): string {
  return [rule.agentId, rule.kind, rule.resourceId ?? ''].join('|')
}

function userRuleKey(rule: UserResourcePolicyRule): string {
  return [rule.agentId, rule.kind].join('|')
}

function isPolicyDocument(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && value.schemaVersion === 1
}

function isResourceKind(value: unknown): value is ScanResourceKind {
  return typeof value === 'string' && resourceKinds.includes(value as ScanResourceKind)
}

function isAgentId(value: unknown): value is AgentId {
  return typeof value === 'string' && agentIds.includes(value as AgentId)
}

function isOptionalResourceId(value: unknown): value is string | undefined {
  return value === undefined || (typeof value === 'string' && value.length > 0)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function canOrganizeResource(target: { agentId: AgentId; kind: ScanResourceKind; resourceId?: string }, policies: ResourcePolicies): boolean {
  const policy = resolveResourcePolicy(target, policies)
  return policy.scan && policy.import && policy.access === 'managed'
}

export function isReadOnlyNativeResource(agentId: AgentId, kind: ScanResourceKind, identifier: string, policies: ResourcePolicies): boolean {
  return resolveResourcePolicy({ agentId, kind, resourceId: `${kind}:${identifier}` }, policies).access === 'readOnly'
}
