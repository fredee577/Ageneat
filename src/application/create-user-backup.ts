import type { AdapterRegistry } from '../app/adapter-registry'
import type { ResourceSourceRegistry } from '../app/resource-source-registry'
import type { AgentId } from '../domain/agent'
import type { ScanReport, ScanResourceKind } from '../contracts/scan-result'
import type { SharedSkillScanReport } from '../contracts/shared-skill-source'
import type { NativeBackupResult } from '../contracts/backup'
import type { SkillSourceMode } from '../contracts/skill-organize'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'

export async function createUserBackup(
  agentId: AgentId,
  report: ScanReport,
  selectedKinds: readonly ScanResourceKind[],
  adapterRegistry: AdapterRegistry,
  nativeGateway: NativeGateway,
  skillOriginalPaths?: readonly string[],
  instructionOriginalPaths?: readonly string[],
): Promise<GatewayResult<NativeBackupResult>> {
  const adapter = adapterRegistry.get(agentId)
  if (!adapter) return { ok: false, error: { code: 'unsupported', params: {} } }

  const initialization = await nativeGateway.initializeAgeneatData()
  if (!initialization.ok) return { ok: false, error: initialization.error }

  return nativeGateway.createUserBackup({
    plans: [adapter.createUserBackupPlan(report, selectedKinds, skillOriginalPaths, instructionOriginalPaths)],
  })
}

/** 用户 Agent 与共享来源按同一个 backupId 提交，payload 仍按 agentId 隔离。 / Submit user and shared-source plans under one backupId while keeping payloads isolated by agentId. */
export async function createOrganizeBackup(
  report: ScanReport,
  selectedKinds: readonly ScanResourceKind[],
  adapterRegistry: AdapterRegistry,
  resourceSourceRegistry: ResourceSourceRegistry,
  nativeGateway: NativeGateway,
  sharedSkillSourceMode: SkillSourceMode,
  skillOriginalPaths?: readonly string[],
  instructionOriginalPaths?: readonly string[],
  sharedSkillReport?: SharedSkillScanReport,
): Promise<GatewayResult<NativeBackupResult>> {
  const adapter = adapterRegistry.get(report.agentId)
  if (!adapter) return { ok: false, error: { code: 'unsupported', params: {} } }

  const initialization = await nativeGateway.initializeAgeneatData()
  if (!initialization.ok) return { ok: false, error: initialization.error }

  const plans = [adapter.createUserBackupPlan(report, selectedKinds, skillOriginalPaths, instructionOriginalPaths)]
  if (sharedSkillReport?.agentsRootAvailable) {
    const sharedSource = resourceSourceRegistry.get(sharedSkillReport.sourceId)
    if (!sharedSource) return { ok: false, error: { code: 'unsupported', params: {} } }
    plans.push(sharedSource.createUserBackupPlan(sharedSkillReport, sharedSkillSourceMode, skillOriginalPaths))
  }
  return nativeGateway.createUserBackup({ plans })
}
