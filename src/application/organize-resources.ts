import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeBackupResult } from '../contracts/backup'
import type { NativePrepareResourceOrganizeResult, NativeResourceOrganizeResult, ResourceConflictDecision } from '../contracts/resource-organize'
import type { ScanReport } from '../contracts/scan-result'
import type { ScanResourceKind } from '../contracts/scan-result'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'

export async function prepareResources(
  report: ScanReport,
  selectedKinds: readonly ScanResourceKind[],
  adapterRegistry: AdapterRegistry,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<NativePrepareResourceOrganizeResult>> {
  const adapter = adapterRegistry.get(report.agentId)
  if (!adapter || !nativeGateway.prepareResources) return { ok: false, error: { code: 'unsupported', params: {} } }
  const initialized = await nativeGateway.initializeAgeneatData()
  if (!initialized.ok) return initialized
  return prepareResourceCandidates(report, selectedKinds, adapterRegistry, nativeGateway)
}

export function organizeResources(
  report: ScanReport,
  selectedKinds: readonly ScanResourceKind[],
  backup: NativeBackupResult,
  prepared: NativePrepareResourceOrganizeResult,
  decisions: readonly ResourceConflictDecision[],
  adapterRegistry: AdapterRegistry,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<NativeResourceOrganizeResult>> {
  const adapter = adapterRegistry.get(report.agentId)
  if (!adapter || !nativeGateway.organizeResources) return Promise.resolve({ ok: false, error: { code: 'unsupported', params: {} } })
  return nativeGateway.organizeResources(adapter.createResourceOrganizeRequest(report, selectedKinds, backup.backupId, prepared, decisions))
}

export async function prepareResourceCandidates(
  report: ScanReport, selectedKinds: readonly ScanResourceKind[], adapterRegistry: AdapterRegistry, gateway: NativeGateway,
): Promise<GatewayResult<NativePrepareResourceOrganizeResult>> {
  const adapter = adapterRegistry.get(report.agentId)
  if (!adapter || !gateway.prepareResources || !gateway.readSourceSnapshots) return { ok: false, error: { code: 'unsupported', params: {} } }
  const request = adapter.createResourceOrganizePreparationRequest(report, selectedKinds)
  const sources = await gateway.readSourceSnapshots(adapter.resourceSourceReferences(request))
  if (!sources.ok) return sources
  try { return await gateway.prepareResources(adapter.resolveResourceSources(request, sources.value)) }
  catch { return { ok: false, error: { code: 'preconditionFailed', params: {} } } }
}
