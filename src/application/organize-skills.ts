import { organizeItem } from '../contracts/organize-report'
import { addIssue, guardedCall, failExecutionGroup, mergeReport, relatedGroups, operationError } from './organize-outcome'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeBackupResult } from '../contracts/backup'
import type {
  NativeOrganizeSkillsRequest,
  NativePrepareSkillOrganizeRequest,
  NativeOrganizeSkillsResult,
  NativePrepareSkillOrganizeResult,
  NativeSkillOrganizeCandidate,
  SkillConflictDecision,
} from '../contracts/skill-organize'
import type { ScanReport } from '../contracts/scan-result'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'
import type { AgentId } from '../domain/agent'

export async function prepareSkills(
  report: ScanReport,
  adapterRegistry: AdapterRegistry,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<NativePrepareSkillOrganizeResult>> {
  const adapter = adapterRegistry.get(report.agentId)
  if (!adapter) return { ok: false, error: { code: 'unsupported', params: {} } }
  return prepareSkillCandidates(adapter.createSkillOrganizeCandidates(report, 'move').candidates, nativeGateway)
}

/** 多来源候选统一预检，Adapter 已在候选中声明复制、迁移与删除边界。 / Preflight mixed-source candidates whose Adapter-defined boundaries are retained. */
export async function prepareSkillCandidates(
  candidates: readonly NativeSkillOrganizeCandidate[],
  nativeGateway: NativeGateway,
): Promise<GatewayResult<NativePrepareSkillOrganizeResult>> {
  if (!nativeGateway.prepareSkills) return { ok: false, error: { code: 'unsupported', params: {} } }
  const initialized = await nativeGateway.initializeAgeneatData()
  if (!initialized.ok) return initialized
  const value: NativePrepareSkillOrganizeResult = { candidates: [], conflicts: [], issues: [], outcomes: [] }
  const valid: NativeSkillOrganizeCandidate[] = []
  for (const candidate of candidates) {
    const result = await guardedCall(() => nativeGateway.prepareSkills!({ candidates: [candidate] }))
    if (result.ok && result.value.candidates.length) valid.push(candidate)
    else addIssue(value, result.ok ? result.value.failures?.[0]?.error ?? { code: 'preconditionFailed', params: { reason: 'invalidSkill' } } : result.error,
      'preflight', 'prepareSkill', organizeItem('skill', candidate.agentId, candidate.originalPath))
    if (!result.ok && result.error.params.blocked === true) { value.blocked = true; break }
  }
  if (valid.length && !value.blocked) {
    // 保留整批同名冲突与软链接关系，单项预检不能代替批次校验。 / Preserve batch conflicts and symlink relations after individual preflight.
    const result = await guardedCall(() => nativeGateway.prepareSkills!({ candidates: valid }))
    if (result.ok) { value.candidates = result.value.candidates; value.conflicts = result.value.conflicts; mergeReport(value, result.value)
        for (const failure of result.value.failures ?? []) addIssue(value, failure.error, 'preflight', 'prepareSkill', organizeItem('skill', failure.candidate.agentId, failure.candidate.originalPath)) }
    else { addIssue(value, result.error, 'preflight', 'prepareSkillBatch'); value.blocked = true }
  }
  return { ok: true, value }
}

export function organizeSkills(
  report: ScanReport,
  backup: NativeBackupResult,
  prepared: NativePrepareSkillOrganizeResult,
  decisions: readonly SkillConflictDecision[],
  adapterRegistry: AdapterRegistry,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<NativeOrganizeSkillsResult>> {
  const adapter = adapterRegistry.get(report.agentId)
  if (!adapter) return Promise.resolve({ ok: false, error: { code: 'unsupported', params: {} } })
  const selectedAdapter = adapter
  return organizeWithAdapter()

  async function organizeWithAdapter(): Promise<GatewayResult<NativeOrganizeSkillsResult>> {
    let nativeWrites: readonly import('../contracts/source-snapshot').NativeFileWrite[] = []
    const references = selectedAdapter.skillOrganizeSourceReferences?.(report, prepared) ?? []
    if (references.length) {
      if (!nativeGateway.readSourceSnapshots) return { ok: false, error: { code: 'unsupported', params: {} } }
      const snapshots = await nativeGateway.readSourceSnapshots(references)
      if (!snapshots.ok) return snapshots
      try { nativeWrites = selectedAdapter.createSkillOrganizeNativeWrites?.(report, prepared, snapshots.value) ?? [] }
      catch { return { ok: false, error: { code: 'preconditionFailed', params: {} } } }
    }
    return organizePreparedSkills(selectedAdapter.createSkillOrganizeRequest(prepared, backup.backupId, decisions, nativeWrites), nativeGateway)
  }
}

export function organizePreparedSkills(
  request: NativeOrganizeSkillsRequest,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<NativeOrganizeSkillsResult>> {
  if (!nativeGateway.organizeSkills) return Promise.resolve({ ok: false, error: { code: 'unsupported', params: {} } })
  return nativeGateway.organizeSkills(request)
}

export async function organizeBatchSkills(
  reports: readonly ScanReport[], backup: NativeBackupResult, prepared: NativePrepareSkillOrganizeResult,
  decisions: readonly SkillConflictDecision[], adapterRegistry: AdapterRegistry, nativeGateway: NativeGateway, deferNativeSettingsFor: ReadonlySet<AgentId> = new Set(),
): Promise<GatewayResult<NativeOrganizeSkillsResult>> {
  if (!nativeGateway.readSourceSnapshots || !nativeGateway.organizeSkills) return { ok: false, error: { code: 'unsupported', params: {} } }
  const value: NativeOrganizeSkillsResult = { skills: [], issues: [], outcomes: [] }
  const references = new Map<AgentId, import('../contracts/source-snapshot').SourceReference[]>()
  for (const report of reports) {
    const adapter = adapterRegistry.get(report.agentId)
    if (adapter) references.set(report.agentId, adapter.skillOrganizeSourceReferences?.(report, prepared) ?? [])
  }
  const groups = relatedGroups(prepared.candidates, (candidate) => [
    `entity:${candidate.resolvedEntityPath}`, `resource:${candidate.resourceId}`,
    ...decisions.filter((decision) => decision.originalPath === candidate.originalPath && decision.resolution === 'new').map((decision) => `resource:skill/${decision.newSkillName}`),
    ...(references.get(candidate.agentId) ?? []).map((source) => `config:${source.agentId}:${source.path}`),
  ])
  for (const candidates of groups) {
    const items = candidates.map((candidate) => organizeItem('skill', candidate.agentId, candidate.originalPath))
    if (value.blocked) { value.outcomes!.push(...items.map((item) => ({ ...item, status: 'skipped' as const }))); continue }
    const own = { candidates, conflicts: prepared.conflicts.filter((conflict) => candidates.includes(conflict.candidate) || candidates.some((candidate) => candidate.originalPath === conflict.candidate.originalPath && candidate.agentId === conflict.candidate.agentId)) }
    const writes: import('../contracts/source-snapshot').NativeFileWrite[] = []
    const deferredItemIds: string[] = []
    let failed = false
    for (const report of reports.filter((report) => candidates.some((candidate) => candidate.agentId === report.agentId))) {
      const adapter = adapterRegistry.get(report.agentId)
      const refs = references.get(report.agentId) ?? []
      // 即使配置延后提交，也先验证可读取和可解析，避免迁移后才发现配置不可用。 / Validate deferred settings before moving any source.
      const snapshots = refs.length ? await guardedCall(() => nativeGateway.readSourceSnapshots!(refs)) : { ok: true as const, value: [] }
      try {
        if (!adapter) throw { code: 'unsupported', params: {} }
        if (!snapshots.ok) throw snapshots.error
        const nextWrites = refs.length ? adapter.createSkillOrganizeNativeWrites?.(report, own, snapshots.value) ?? [] : []
        if (!deferNativeSettingsFor.has(report.agentId)) writes.push(...nextWrites)
        else if (nextWrites.length) for (const candidate of candidates.filter(item => item.agentId === report.agentId)) {
          const individual = { candidates: [candidate], conflicts: [] }
          if (adapter.createSkillOrganizeNativeWrites?.(report, individual, snapshots.value).length) deferredItemIds.push(organizeItem('skill', candidate.agentId, candidate.originalPath).itemId)
        }
      } catch (reason) {
        const error = operationError(reason)
        for (const item of items.filter((item) => item.agentId === report.agentId)) addIssue(value, error, 'execute', 'prepareSettings', item)
        for (const item of items.filter((item) => item.agentId !== report.agentId)) value.outcomes!.push({ ...item, status: 'skipped' })
        failed = true; break
      }
    }
    if (failed) continue
    const result = await guardedCall(() => nativeGateway.organizeSkills!({ backupId: backup.backupId, candidates, decisions: decisions.filter((decision) => candidates.some((candidate) => candidate.originalPath === decision.originalPath)), nativeWrites: writes }))
    if (result.ok) {
      ;(value.deferredSettingsItemIds ??= []).push(...deferredItemIds)
      ;(value.settingsWrites ??= []).push(...writes)
      value.skills.push(...result.value.skills); mergeReport(value, result.value)
      value.outcomes!.push(...items.map((item) => ({ ...item, status: 'done' as const })))
    } else failExecutionGroup(value, items, result.error)
  }
  return { ok: true, value }
}
