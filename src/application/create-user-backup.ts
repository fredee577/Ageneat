import type { AdapterRegistry } from './ports/adapter-registry'
import type { ResourceSourceRegistry } from './ports/adapter-registry'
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

/** Agent 与共享来源共用 backupId，按 agentId 隔离。 / Share backupId across Agent and shared sources; isolate by agentId. */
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

/** 多 Agent 共用 backupId，按来源 agentId 隔离。 / Share backupId across Agents; isolate by source agentId. */
export async function createOrganizeBatchBackup(
  participants: readonly { report: ScanReport, selectedKinds: readonly ScanResourceKind[] }[],
  adapterRegistry: AdapterRegistry,
  resourceSourceRegistry: ResourceSourceRegistry,
  nativeGateway: NativeGateway,
  sharedSkillSourceMode: SkillSourceMode,
  skillOriginalPaths?: readonly string[],
  instructionOriginalPaths?: readonly string[],
  sharedSkillReport?: SharedSkillScanReport,
  preparedResources?: import('../contracts/resource-organize').NativePrepareResourceOrganizeResult,
): Promise<GatewayResult<NativeBackupResult>> {
  const initialization = await nativeGateway.initializeAgeneatData()
  if (!initialization.ok) return { ok: false, error: initialization.error }
  const plans = participants.flatMap(({ report, selectedKinds }) => {
    const adapter = adapterRegistry.get(report.agentId)
    return adapter ? [adapter.createUserBackupPlan(report, selectedKinds, skillOriginalPaths, instructionOriginalPaths)] : []
  })
  if (plans.length !== participants.length) return { ok: false, error: { code: 'unsupported', params: {} } }
  if (sharedSkillReport?.agentsRootAvailable) {
    const sharedSource = resourceSourceRegistry.get(sharedSkillReport.sourceId)
    if (!sharedSource) return { ok: false, error: { code: 'unsupported', params: {} } }
    plans.push(sharedSource.createUserBackupPlan(sharedSkillReport, sharedSkillSourceMode, skillOriginalPaths))
  }
  if (preparedResources) {
    // 仅备份最终候选所需的配置，避免预检剔除项重新阻断备份。 / Back up settings only for surviving candidates.
    for (const plan of plans) {
      const needed = new Set([
        ...preparedResources.mcps.filter((item) => item.agentId === plan.agentId).map((item) => item.source.path),
        ...preparedResources.plugins.filter((item) => item.agentId === plan.agentId && (item.userEnabled || item.libraryAction === 'register')).map((item) => item.settings.path),
      ])
      const participant = participants.find((item) => item.report.agentId === plan.agentId)
      const adapter = adapterRegistry.get(plan.agentId)
      if (participant && adapter) {
        const ownSkills = adapter.createSkillOrganizeCandidates(participant.report, sharedSkillSourceMode).candidates.filter((candidate) => skillOriginalPaths?.includes(candidate.originalPath))
        if (ownSkills.length) {
          const skillPlan = adapter.createUserBackupPlan(participant.report, ['skill'], skillOriginalPaths, [])
          for (const entry of skillPlan.entries.filter((entry) => entry.modules.includes('agentSettings'))) needed.add(entry.originalPath)
        }
      }
      plan.entries = plan.entries.filter((entry) => entry.modules.includes('skill') || entry.modules.includes('instruction') || needed.has(entry.originalPath))
    }
  }
  return nativeGateway.createUserBackup({ plans })
}
