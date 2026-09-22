import type { ResourcePolicies, ResourcePolicy, ResourcePolicyRule, ResolvedResourcePolicy } from '../contracts/resource-policy'
import type { ScanReport, ScanResource, ScanResourceKind } from '../contracts/scan-result'
import type { SharedSkillScanReport } from '../contracts/shared-skill-source'
import { agentIds, type AgentId } from '../domain/agent'

const resourceKinds: readonly ScanResourceKind[] = ['instruction', 'skill', 'mcp', 'plugin', 'apiKey']

export const emptyResourcePolicy: ResourcePolicy = { rules: [] }
export const emptyResourcePolicies: ResourcePolicies = {
  builtIn: emptyResourcePolicy,
  user: emptyResourcePolicy,
}

export function parseResourcePolicy(value: unknown): ResourcePolicy {
  if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.rules)) return emptyResourcePolicy
  const seen = new Set<string>()
  const rules = value.rules.flatMap((candidate) => {
    const rule = parseRule(candidate)
    if (!rule) return []
    const key = [rule.agentId, rule.kind ?? '', rule.resourceId ?? ''].join('|')
    if (seen.has(key)) return []
    seen.add(key)
    return [rule]
  })
  return { rules }
}

export function resolveResourcePolicy(
  target: { agentId: AgentId; kind: ScanResourceKind; resourceId?: string },
  policies: ResourcePolicies,
): ResolvedResourcePolicy {
  return {
    scanIgnore: resolveField('scanIgnore', target, policies),
    organizeProtected: resolveField('organizeProtected', target, policies),
  }
}

export function isScanKindIgnored(agentId: AgentId, kind: ScanResourceKind, policies: ResourcePolicies): boolean {
  return resolveResourcePolicy({ agentId, kind }, policies).scanIgnore
}

export function filterIgnoredScanReport(report: ScanReport, policies: ResourcePolicies): ScanReport {
  return { ...report, resources: report.resources.filter((resource) => !resolveResourcePolicy(resourceTarget(report.agentId, resource), policies).scanIgnore) }
}

export function filterOrganizeProtectedReport(report: ScanReport, policies: ResourcePolicies): ScanReport {
  return { ...report, resources: report.resources.filter((resource) => !resolveResourcePolicy(resourceTarget(report.agentId, resource), policies).organizeProtected) }
}

export function filterIgnoredSharedSkillReport(report: SharedSkillScanReport, policies: ResourcePolicies): SharedSkillScanReport {
  return { ...report, resources: report.resources.filter((resource) => !resolveResourcePolicy(resourceTarget(report.sourceId, resource), policies).scanIgnore) }
}

export function filterOrganizeProtectedSharedSkillReport(report: SharedSkillScanReport, policies: ResourcePolicies): SharedSkillScanReport {
  return { ...report, resources: report.resources.filter((resource) => !resolveResourcePolicy(resourceTarget(report.sourceId, resource), policies).organizeProtected) }
}

function resolveField(
  field: 'scanIgnore' | 'organizeProtected',
  target: { agentId: AgentId; kind: ScanResourceKind; resourceId?: string },
  policies: ResourcePolicies,
): boolean {
  return findField(policies.user.rules, field, target) ?? findField(policies.builtIn.rules, field, target) ?? false
}

function findField(
  rules: readonly ResourcePolicyRule[],
  field: 'scanIgnore' | 'organizeProtected',
  target: { agentId: AgentId; kind: ScanResourceKind; resourceId?: string },
): boolean | undefined {
  return rules
    .filter((rule) => matches(rule, target) && typeof rule[field] === 'boolean')
    .sort((left, right) => specificity(right) - specificity(left))
    .map((rule) => rule[field])
    .find((value): value is boolean => typeof value === 'boolean')
}

function matches(rule: ResourcePolicyRule, target: { agentId: AgentId; kind: ScanResourceKind; resourceId?: string }): boolean {
  return rule.agentId === target.agentId
    && (!rule.kind || rule.kind === target.kind)
    && (!rule.resourceId || rule.resourceId === target.resourceId)
}

function specificity(rule: ResourcePolicyRule): number {
  return Number(Boolean(rule.kind)) + Number(Boolean(rule.resourceId))
}

function resourceTarget(agentId: AgentId, resource: ScanResource) {
  return { agentId, kind: resource.kind, resourceId: resource.id }
}

function parseRule(value: unknown): ResourcePolicyRule | null {
  if (!isRecord(value) || typeof value.agentId !== 'string' || !agentIds.includes(value.agentId as AgentId)) return null
  if (value.kind !== undefined && (typeof value.kind !== 'string' || !resourceKinds.includes(value.kind as ScanResourceKind))) return null
  if (value.resourceId !== undefined && (typeof value.resourceId !== 'string' || value.resourceId.length === 0 || value.kind === undefined)) return null
  if (value.scanIgnore !== undefined && typeof value.scanIgnore !== 'boolean') return null
  if (value.organizeProtected !== undefined && typeof value.organizeProtected !== 'boolean') return null
  if (value.scanIgnore === undefined && value.organizeProtected === undefined) return null
  return {
    agentId: value.agentId as AgentId,
    ...(typeof value.kind === 'string' ? { kind: value.kind as ScanResourceKind } : {}),
    ...(typeof value.resourceId === 'string' ? { resourceId: value.resourceId } : {}),
    ...(typeof value.scanIgnore === 'boolean' ? { scanIgnore: value.scanIgnore } : {}),
    ...(typeof value.organizeProtected === 'boolean' ? { organizeProtected: value.organizeProtected } : {}),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
