import type { AppError } from '../contracts/app-error'
import type { ScanReport, ScanResourceKind } from '../contracts/scan-result'
import type { SharedSkillScanReport } from '../contracts/shared-skill-source'
import type { ResourcePolicies } from '../contracts/resource-policy'
import type { AgentId } from '../domain/agent'
import type { AdapterRegistry, ResourceSourceRegistry } from './ports/adapter-registry'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import { scanUserResourceStage } from './resource-scan'
import { scanSharedSkills } from './shared-skill-scan'
import { enrichScanLibraryStatus, enrichSharedSkillLibraryStatus } from './scan-library-status'
import { emptyResourcePolicies, filterScanDisabledReport, filterScanDisabledSharedSkillReport, isScanKindEnabled } from './resource-policy'

export type ScanState =
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | { kind: 'scanning'; activeKind: ScanResourceKind; activeSharedSkillSource?: boolean; report?: ScanReport; sharedSkillReport?: SharedSkillScanReport; visibleKinds: ScanResourceKind[] }
  | { kind: 'revealing'; activeKind: ScanResourceKind; report: ScanReport; sharedSkillReport?: SharedSkillScanReport; visibleKinds: ScanResourceKind[] }
  | { kind: 'ready'; report: ScanReport; sharedSkillReport?: SharedSkillScanReport }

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
  try {
    const shared = sharedReport
      ? { ok: true as const, value: sharedReport }
      : !isScanKindEnabled('agentsSharedSkills', 'skill', policies)
        ? { ok: true as const, value: emptySharedSkillReport() }
        : await scanSharedSkills(sources, gateway)
    if (cancelled()) return { ok: true, value: undefined }
    if (!shared.ok) return shared
    let sharedSkillReport = filterScanDisabledSharedSkillReport(shared.value, policies)
    if (!sharedReport && sharedSkillReport.agentsRootAvailable) sharedSkillReport = await enrichSharedSkillLibraryStatus(sharedSkillReport, sources, gateway)
    if (!sharedReport && sharedSkillReport.agentsRootAvailable) {
      await progress({ kind: 'scanning', activeKind: 'skill', activeSharedSkillSource: true, sharedSkillReport, visibleKinds: [] })
    }
    let report: ScanReport | undefined
    const visibleKinds: ScanResourceKind[] = []
    for (const activeKind of ['instruction', 'skill', 'mcp', 'plugin', 'apiKey'] as const) {
      if (cancelled()) return { ok: true, value: undefined }
      if (!isScanKindEnabled(agentId, activeKind, policies)) continue
      await progress({ kind: 'scanning', activeKind, report, sharedSkillReport, visibleKinds: [...visibleKinds] })
      if (cancelled()) return { ok: true, value: undefined }
      const result = await scanUserResourceStage(agentId, activeKind, adapters, gateway)
      if (cancelled()) return { ok: true, value: undefined }
      if (!result.ok) return result
      if (!result.value.rootAvailable) {
        await progress({ kind: 'ready', report: emptyScanReport(false, agentId), sharedSkillReport })
        return { ok: true, value: undefined }
      }
      report = mergeScanReports(report, filterScanDisabledReport(result.value, policies))
      visibleKinds.push(activeKind)
      await progress({ kind: 'revealing', activeKind, report, sharedSkillReport, visibleKinds: [...visibleKinds] })
    }
    if (cancelled()) return { ok: true, value: undefined }
    report = report ? await enrichScanLibraryStatus(report, adapters, gateway) : emptyScanReport(true, agentId)
    if (!cancelled()) await progress({ kind: 'ready', report, sharedSkillReport })
    return { ok: true, value: undefined }
  } catch { return { ok: false, error: { code: 'scanFailed', params: {} } } }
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
