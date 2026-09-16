import type { ScanReport, ScanResourceKind } from '../contracts/scan-result'
import type { SharedSkillScanReport } from '../contracts/shared-skill-source'
import type { AgentId } from '../domain/agent'
import type { AdapterRegistry, ResourceSourceRegistry } from './ports/adapter-registry'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import { scanUserResourceStage } from './resource-scan'
import { scanSharedSkills } from './shared-skill-scan'
import { enrichScanLibraryStatus, enrichSharedSkillLibraryStatus } from './scan-library-status'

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
): Promise<GatewayResult<void>> {
  try {
    const shared = await scanSharedSkills(sources, gateway)
    if (cancelled()) return { ok: true, value: undefined }
    if (!shared.ok) return shared
    let sharedSkillReport = shared.value
    if (sharedSkillReport.agentsRootAvailable) {
      await progress({ kind: 'scanning', activeKind: 'skill', activeSharedSkillSource: true, sharedSkillReport, visibleKinds: [] })
    }
    let report: ScanReport | undefined
    const visibleKinds: ScanResourceKind[] = []
    for (const activeKind of ['instruction', 'skill', 'mcp', 'plugin', 'apiKey'] as const) {
      if (cancelled()) return { ok: true, value: undefined }
      await progress({ kind: 'scanning', activeKind, report, sharedSkillReport, visibleKinds: [...visibleKinds] })
      if (cancelled()) return { ok: true, value: undefined }
      const result = await scanUserResourceStage(agentId, activeKind, adapters, gateway)
      if (cancelled()) return { ok: true, value: undefined }
      if (!result.ok) return result
      if (!result.value.rootAvailable) {
        await progress({ kind: 'ready', report: emptyScanReport(false, agentId), sharedSkillReport })
        return { ok: true, value: undefined }
      }
      report = mergeScanReports(report, result.value)
      visibleKinds.push(activeKind)
      await progress({ kind: 'revealing', activeKind, report, sharedSkillReport, visibleKinds: [...visibleKinds] })
    }
    if (cancelled()) return { ok: true, value: undefined }
    report = report ? await enrichScanLibraryStatus(report, adapters, gateway) : emptyScanReport(true, agentId)
    if (sharedSkillReport.agentsRootAvailable) sharedSkillReport = await enrichSharedSkillLibraryStatus(sharedSkillReport, sources, gateway)
    if (!cancelled()) await progress({ kind: 'ready', report, sharedSkillReport })
    return { ok: true, value: undefined }
  } catch { return { ok: false, error: { code: 'scanFailed', params: {} } } }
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

