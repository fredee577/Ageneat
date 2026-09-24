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

/** 多 Agent 共享一个 backupId，manifest 仍按来源 agentId 隔离。 / Multiple Agents share one backupId while manifest entries remain isolated by source agentId. */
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
        // 配置路径仍由 Adapter 声明；此处只做集合筛选。 / The adapter owns settings paths; this layer only filters sets.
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
