import { organizeItem } from '../contracts/organize-report'
import { addIssue, guardedCall, failExecutionGroup, mergeReport, operationError } from './organize-outcome'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeBackupResult } from '../contracts/backup'
import type { NativeInstructionOrganizeResult, NativePrepareInstructionOrganizeResult } from '../contracts/instruction-organize'
import type { ScanReport } from '../contracts/scan-result'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'

/** 在已验证的备份之后，将选中的 Agent Instruction 迁移至 Library。 */
export async function organizeInstructions(
  report: ScanReport,
  backup: NativeBackupResult,
  prepared: NativePrepareInstructionOrganizeResult,
  adapterRegistry: AdapterRegistry,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<NativeInstructionOrganizeResult>> {
  const adapter = adapterRegistry.get(report.agentId)
  if (!adapter) return { ok: false, error: { code: 'unsupported', params: {} } }

  return nativeGateway.organizeInstructions(adapter.createInstructionOrganizeRequest(report, backup.backupId, prepared))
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

export async function prepareBatchInstructions(
  reports: readonly ScanReport[], adapterRegistry: AdapterRegistry, nativeGateway: NativeGateway,
): Promise<GatewayResult<NativePrepareInstructionOrganizeResult>> {
  if (!nativeGateway.prepareInstructions) return { ok: false, error: { code: 'unsupported', params: {} } }
  const initialized = await nativeGateway.initializeAgeneatData()
  if (!initialized.ok) return initialized
  const value: NativePrepareInstructionOrganizeResult = { candidates: [], issues: [], outcomes: [] }
  for (const report of reports) {
    const adapter = adapterRegistry.get(report.agentId)
    if (!adapter) { addIssue(value, { code: 'unsupported', params: {} }, 'preflight', 'prepareInstruction'); continue }
    let request: ReturnType<typeof adapter.createInstructionOrganizePreparationRequest>
    try { request = adapter.createInstructionOrganizePreparationRequest(report) }
    catch (reason) { addIssue(value, { ...operationError(reason), params: { ...operationError(reason).params, agentId: report.agentId } }, 'preflight', 'prepareInstruction'); continue }
    for (const source of request.sources) {
      const result = await guardedCall(() => nativeGateway.prepareInstructions!({ ...request, sources: [source] }))
      if (result.ok) { value.candidates.push(...result.value.candidates.map((candidate) => ({ ...candidate, agentId: report.agentId }))); mergeReport(value, result.value) }
      else addIssue(value, result.error, 'preflight', 'readSource', organizeItem('instruction', report.agentId, source.originalPath))
    }
  }
  return { ok: true, value }
}

export async function organizeBatchInstructions(
  reports: readonly ScanReport[], backup: NativeBackupResult, prepared: NativePrepareInstructionOrganizeResult,
  adapterRegistry: AdapterRegistry, nativeGateway: NativeGateway,
): Promise<GatewayResult<NativeInstructionOrganizeResult>> {
  const value: NativeInstructionOrganizeResult = { modules: [], issues: [], outcomes: [] }
  // 各来源串行提交公共 registry，失败不覆盖此前结果。 / Serialize shared-registry commits and retain earlier results on failure.
  for (const report of reports) {
    const adapter = adapterRegistry.get(report.agentId)
    if (!adapter) { value.blocked = true; addIssue(value, { code: 'unsupported', params: {} }, 'execute', 'prepareInstruction'); break }
    let request: ReturnType<typeof adapter.createInstructionOrganizeRequest>
    try { request = adapter.createInstructionOrganizeRequest(report, backup.backupId, prepared) }
    catch (reason) {
      for (const candidate of prepared.candidates.filter((candidate) => candidate.agentId === report.agentId)) addIssue(value, operationError(reason), 'execute', 'prepareInstruction', organizeItem('instruction', report.agentId, candidate.originalPath))
      continue
    }
    for (const source of request.sources) {
      const candidates = prepared.candidates.filter((candidate) => candidate.originalPath === source.originalPath && (!candidate.agentId || candidate.agentId === report.agentId))
      if (!candidates.length) continue
      const item = organizeItem('instruction', report.agentId, source.originalPath)
      if (value.blocked) { value.outcomes!.push({ ...item, status: 'skipped' }); continue }
      const result = await guardedCall(() => nativeGateway.organizeInstructions({ ...request, sources: [source], candidates }))
      if (result.ok) { value.modules.push(...result.value.modules.map((module) => ({ ...module, agentId: report.agentId }))); value.outcomes!.push({ ...item, status: 'done' }); mergeReport(value, result.value) }
      else failExecutionGroup(value, [item], result.error)
    }
  }
  return { ok: true, value }
}
