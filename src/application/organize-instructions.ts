import type { AdapterRegistry } from '../app/adapter-registry'
import type { NativeBackupResult } from '../contracts/backup'
import type { InstructionConflictDecision, NativeInstructionOrganizeResult, NativePrepareInstructionOrganizeResult } from '../contracts/instruction-organize'
import type { ScanReport } from '../contracts/scan-result'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'

/** 在已验证的备份之后，将选中的 Agent Instruction 迁移至 Library。 */
export async function organizeInstructions(
  report: ScanReport,
  backup: NativeBackupResult,
  prepared: NativePrepareInstructionOrganizeResult,
  decisions: readonly InstructionConflictDecision[],
  adapterRegistry: AdapterRegistry,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<NativeInstructionOrganizeResult>> {
  const adapter = adapterRegistry.get(report.agentId)
  if (!adapter) return { ok: false, error: { code: 'unsupported', params: {} } }

  return nativeGateway.organizeInstructions(adapter.createInstructionOrganizeRequest(report, backup.backupId, prepared, decisions))
}

export async function prepareInstructions(
  report: ScanReport,
  adapterRegistry: AdapterRegistry,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<NativePrepareInstructionOrganizeResult>> {
  const adapter = adapterRegistry.get(report.agentId)
  if (!adapter || !nativeGateway.prepareInstructions) return { ok: false, error: { code: 'unsupported', params: {} } }
  const initialized = await nativeGateway.initializeAgeneatData()
  if (!initialized.ok) return initialized
  return nativeGateway.prepareInstructions(adapter.createInstructionOrganizePreparationRequest(report))
}
