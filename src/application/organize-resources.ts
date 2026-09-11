import type { AdapterRegistry } from '../app/adapter-registry'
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
  return nativeGateway.prepareResources(adapter.createResourceOrganizePreparationRequest(report, selectedKinds))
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
