import { agentIds, type AgentId } from '../domain/agent'
import type { AppError } from '../contracts/app-error'
import type { OrganizeItem, OrganizeIssue, OrganizeReport } from '../contracts/organize-report'
import type { GatewayResult } from './ports/native-gateway'

export function operationError(reason: unknown): AppError {
  if (reason && typeof reason === 'object' && 'code' in reason && 'params' in reason) return reason as AppError
  // 不把解析器原文带入反馈，避免配置值或密钥泄漏。 / Never expose parser text containing configuration values or secrets.
  return { code: 'operationFailed', params: {} }
}

export async function guardedCall<T>(call: () => Promise<GatewayResult<T>>): Promise<GatewayResult<T>> {
  try { return await call() } catch (reason) { return { ok: false, error: operationError(reason) } }
}

export function addIssue(report: OrganizeReport, error: AppError, phase: OrganizeIssue['phase'], operation: string, item?: OrganizeItem, executing = false) {
  const effect = error.params.effect === 'unchanged' || error.params.effect === 'partial' || error.params.effect === 'unknown'
    ? error.params.effect : executing ? 'unknown' : 'unchanged'
  const sourcePath = item?.sourcePath ?? (typeof error.params.sourcePath === 'string' ? error.params.sourcePath : typeof error.params.path === 'string' ? error.params.path : undefined)
  const path = typeof error.params.path === 'string' ? error.params.path : undefined
  const issue: OrganizeIssue = {
    ...item, agentId: item?.agentId ?? (agentIds.includes(error.params.agentId as AgentId) ? error.params.agentId as AgentId : undefined), phase, operation: typeof error.params.operation === 'string' ? error.params.operation : operation,
    sourcePath,
    targetPath: path && path !== sourcePath && (!sourcePath || !path.endsWith(`/${sourcePath}`)) ? path : undefined,
    error, effect,
  }
  ;(report.issues ??= []).push(issue)
  if (item) (report.outcomes ??= []).push({ ...item, status: 'failed' })
  // 单项结果不确定不扩散到独立分组；公共存储故障仍阻止写入。 / Isolate uncertain item outcomes; shared storage failures still stop writes.
  if (error.params.blocked === true) report.blocked = true
  return issue
}

export function mergeReport(target: OrganizeReport, source: OrganizeReport) {
  (target.issues ??= []).push(...source.issues ?? [])
  ;(target.outcomes ??= []).push(...source.outcomes ?? [])
  target.blocked ||= source.blocked ?? false
}

/** 仅按实际共享写入、实体和目标连接现有候选。 / Connect candidates only through actual shared writes, entities and destinations. */
export function relatedGroups<T>(items: readonly T[], keys: (item: T) => readonly string[]): T[][] {
  const groups: { items: T[]; keys: Set<string> }[] = []
  for (const item of items) {
    const own = new Set(keys(item))
    const matches = groups.filter((group) => [...own].some((key) => group.keys.has(key)))
    const group = { items: [item, ...matches.flatMap((match) => match.items)], keys: new Set([...own, ...matches.flatMap((match) => [...match.keys])]) }
    for (const match of matches) groups.splice(groups.indexOf(match), 1)
    groups.push(group)
  }
  return groups.map((group) => group.items.sort((left, right) => items.indexOf(left) - items.indexOf(right))).sort((left, right) => items.indexOf(left[0]) - items.indexOf(right[0]))
}

export function failExecutionGroup(report: OrganizeReport, items: OrganizeItem[], error: AppError) {
  const path = error.params.sourcePath ?? error.params.path
  const failed = items.find((item) => item.sourcePath === path && (!error.params.itemName || item.name === error.params.itemName)) ?? (items.length === 1 ? items[0] : undefined)
  if (error.params.effect === 'partial') {
    for (const item of items) addIssue(report, error, 'execute', 'execute', item, true)
  } else {
    addIssue(report, error, 'execute', 'execute', failed, true)
    for (const item of items) if (item !== failed) (report.outcomes ??= []).push({ ...item, status: 'skipped' })
  }
}
