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
  return nativeGateway.prepareSkills({ candidates: [...candidates] })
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
  return organizePreparedSkills(adapter.createSkillOrganizeRequest(prepared, backup.backupId, decisions), nativeGateway)
}

export function organizePreparedSkills(
  request: NativeOrganizeSkillsRequest,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<NativeOrganizeSkillsResult>> {
  if (!nativeGateway.organizeSkills) return Promise.resolve({ ok: false, error: { code: 'unsupported', params: {} } })
  return nativeGateway.organizeSkills(request)
}
