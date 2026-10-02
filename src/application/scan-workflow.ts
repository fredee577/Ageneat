import type { AppError } from '../contracts/app-error'
import type { ScanKindFailure, ScanReport, ScanResourceKind } from '../contracts/scan-result'
import type { SharedSkillScanReport } from '../contracts/shared-skill-source'
import type { ResourcePolicies } from '../contracts/resource-policy'
import type { AgentId } from '../domain/agent'
import type { AdapterRegistry, ResourceSourceRegistry } from './ports/adapter-registry'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import { scanUserResourceStage } from './resource-scan'
import { scanSharedSkills } from './shared-skill-scan'
import { enrichScanLibraryStatus, enrichSharedSkillLibraryStatus } from './scan-library-status'
import { emptyResourcePolicies, filterScanDisabledReport, filterScanDisabledSharedSkillReport, isScanKindEnabled } from './resource-policy'
import { canScanAgent, type DiscoveredAgent } from './find-installed-agents'

export type ScanState =
  | { kind: 'configRootMissing' }
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | { kind: 'scanning'; activeKind: ScanResourceKind; activeSharedSkillSource?: boolean; failures: ScanKindFailure[]; report?: ScanReport; sharedSkillError?: AppError; sharedSkillReport?: SharedSkillScanReport; visibleKinds: ScanResourceKind[] }
  | { kind: 'revealing'; activeKind: ScanResourceKind; failures: ScanKindFailure[]; report: ScanReport; sharedSkillError?: AppError; sharedSkillReport?: SharedSkillScanReport; visibleKinds: ScanResourceKind[] }
  | { kind: 'checking'; failures: ScanKindFailure[]; report: ScanReport; sharedSkillError?: AppError; sharedSkillReport?: SharedSkillScanReport; visibleKinds: ScanResourceKind[] }
  | { kind: 'ready'; failures: ScanKindFailure[]; report: ScanReport; sharedSkillError?: AppError; sharedSkillReport?: SharedSkillScanReport }

export function planDiscoveredAgentScans(agents: readonly DiscoveredAgent[]): { agentId: AgentId; kind: 'scan' | 'configRootMissing' }[] {
  return agents.filter(canScanAgent).map(agent => ({ agentId: agent.agentId, kind: agent.configRoot ? 'scan' : 'configRootMissing' }))
}

export function onlyMissingConfigRoots(states: readonly ScanState[]): boolean {
  return states.length > 0 && states.every(state => state.kind === 'configRootMissing')
}

// 缺目录仅发布展示状态，不调用 Agent 或共享资源扫描。 / Missing roots emit display state without invoking Agent or shared-resource scans.
export async function runDiscoveredAgentScans(
  agents: readonly DiscoveredAgent[], adapters: AdapterRegistry, sources: ResourceSourceRegistry, gateway: NativeGateway,
  progress: (agentId: AgentId, state: ScanState) => void | Promise<void>,
  cancelled: () => boolean = () => false,
  onError?: (agentId: AgentId, error: AppError) => void,
  policies: ResourcePolicies = emptyResourcePolicies,
): Promise<GatewayResult<void>> {
  const plan = planDiscoveredAgentScans(agents)
  for (const target of plan) {
    if (cancelled()) return { ok: true, value: undefined }
    if (target.kind === 'configRootMissing') await progress(target.agentId, { kind: 'configRootMissing' })
  }
  return runInstalledAgentScans(plan.filter(target => target.kind === 'scan').map(target => target.agentId), adapters, sources, gateway, progress, cancelled, onError, policies)
}

export async function runResourceScan(
  agentId: AgentId,
  adapters: AdapterRegistry,
  sources: ResourceSourceRegistry,
  gateway: NativeGateway,
  progress: (state: ScanState) => void | Promise<void>,
  cancelled: () => boolean = () => false,
  sharedReport?: SharedSkillScanReport,
  policies: ResourcePolicies = emptyResourcePolicies,
): Promise<GatewayResult<void>> {
  const failures: ScanKindFailure[] = []
  let sharedSkillError: AppError | undefined
  let sharedSkillReport = sharedReport ?? emptySharedSkillReport()
  if (!sharedReport && isScanKindEnabled('agentsSharedSkills', 'skill', policies)) {
    try {
      const shared = await scanSharedSkills(sources, gateway)
      if (shared.ok) sharedSkillReport = filterScanDisabledSharedSkillReport(shared.value, policies)
      else sharedSkillError = shared.error
    } catch { sharedSkillError = { code: 'scanFailed', params: {} } }
  }
  if (cancelled()) return { ok: true, value: undefined }
  if (!sharedReport && sharedSkillReport.agentsRootAvailable) {
    try { sharedSkillReport = await enrichSharedSkillLibraryStatus(sharedSkillReport, sources, gateway) }
    catch { /* 展示状态比对失败不影响扫描结果。 / Display-only Library matching never blocks scan results. */ }
  }
  if (!sharedReport && sharedSkillReport.agentsRootAvailable) {
    await progress({ kind: 'scanning', activeKind: 'skill', activeSharedSkillSource: true, failures, sharedSkillError, sharedSkillReport, visibleKinds: [] })
  }
  let report: ScanReport | undefined
  const visibleKinds: ScanResourceKind[] = []
  for (const activeKind of ['instruction', 'skill', 'mcp', 'plugin', 'apiKey'] as const) {
    if (cancelled()) return { ok: true, value: undefined }
    if (!isScanKindEnabled(agentId, activeKind, policies)) continue
    await progress({ kind: 'scanning', activeKind, failures, report, sharedSkillError, sharedSkillReport, visibleKinds: [...visibleKinds] })
    if (cancelled()) return { ok: true, value: undefined }
    const result = await scanUserResourceStage(agentId, activeKind, adapters, gateway)
    if (cancelled()) return { ok: true, value: undefined }
    if (!result.ok) {
      failures.push({ error: result.error, kind: activeKind, phase: result.phase })
      await progress({ kind: 'revealing', activeKind, failures: [...failures], report: report ?? emptyScanReport(true, agentId), sharedSkillError, sharedSkillReport, visibleKinds: [...visibleKinds] })
      continue
    }
    if (!result.value.rootAvailable) {
      await progress({ kind: 'ready', failures, report: emptyScanReport(false, agentId), sharedSkillError, sharedSkillReport })
      return { ok: true, value: undefined }
    }
    report = mergeScanReports(report, filterScanDisabledReport(result.value, policies))
    visibleKinds.push(activeKind)
    await progress({ kind: 'revealing', activeKind, failures: [...failures], report, sharedSkillError, sharedSkillReport, visibleKinds: [...visibleKinds] })
  }
  if (cancelled()) return { ok: true, value: undefined }
  const completedReport = report ?? emptyScanReport(true, agentId)
  await progress({ kind: 'checking', failures, report: completedReport, sharedSkillError, sharedSkillReport, visibleKinds: [...visibleKinds] })
  if (cancelled()) return { ok: true, value: undefined }
  try { report = await enrichScanLibraryStatus(completedReport, adapters, gateway) }
  catch { report = completedReport }
  if (!cancelled()) await progress({ kind: 'ready', failures, report, sharedSkillError, sharedSkillReport })
  return { ok: true, value: undefined }
}

export async function runInstalledAgentScans(
  agentIds: AgentId[], adapters: AdapterRegistry, sources: ResourceSourceRegistry, gateway: NativeGateway,
  progress: (agentId: AgentId, state: ScanState) => void | Promise<void>,
  cancelled: () => boolean = () => false,
  onError?: (agentId: AgentId, error: AppError) => void,
  policies: ResourcePolicies = emptyResourcePolicies,
): Promise<GatewayResult<void>> {
  let shared: SharedSkillScanReport | undefined
  let failure: GatewayResult<void> = { ok: true, value: undefined }
  // 共享来源仅扫描一次，各 Agent 结果独立保留。 / Scan shared sources once and retain each Agent's report separately.
  for (const agentId of [...new Set(agentIds)]) {
    if (cancelled()) break
    const result = await runResourceScan(agentId, adapters, sources, gateway, async (state) => {
      if ('sharedSkillReport' in state && state.sharedSkillReport) shared = state.sharedSkillReport
      await progress(agentId, state)
    }, cancelled, shared, policies)
    if (!result.ok) {
      failure = result
      onError?.(agentId, result.error)
    }
  }
  return failure
}

function mergeScanReports(current: ScanReport | undefined, next: ScanReport): ScanReport {
  return {
    agentId: next.agentId,
    rootAvailable: (current?.rootAvailable ?? true) && next.rootAvailable,
    resources: [...(current?.resources ?? []), ...next.resources],
    skippedPaths: [...new Set([...(current?.skippedPaths ?? []), ...next.skippedPaths])],
    symlinkPaths: [...new Set([...(current?.symlinkPaths ?? []), ...(next.symlinkPaths ?? [])])],
  }
}

export function emptyScanReport(rootAvailable: boolean, agentId: AgentId): ScanReport {
  return { agentId, rootAvailable, resources: [], skippedPaths: [], symlinkPaths: [] }
}

function emptySharedSkillReport(): SharedSkillScanReport {
  return { sourceId: 'agentsSharedSkills', agentsRootAvailable: false, resources: [], skippedPaths: [], symlinkPaths: [] }
}
