import { findInstalledAgents } from './find-installed-agents'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import type { AdapterRegistry, ResourceSourceRegistry } from './ports/adapter-registry'
import type { InitializationStatus, NativeInitializationStatus } from '../contracts/initialization'
import type { ScanReport, ScanResourceKind } from '../contracts/scan-result'
import type { SharedSkillScanReport } from '../contracts/shared-skill-source'
import type { ResourcePolicies } from '../contracts/resource-policy'
import type { OrganizeWorkflowOptions } from './organize-workflow'
import { createOrganizeBackup } from './create-user-backup'
import { prepareInstructions, organizeInstructions } from './organize-instructions'
import { prepareResources, organizeResources } from './organize-resources'
import { prepareSkillCandidates, organizePreparedSkills } from './organize-skills'
import { createSessionLoadSummaries, type SessionLoadSummary } from './session-load-summary'
import { emptyResourcePolicies, filterOrganizeProtectedReport, filterOrganizeProtectedSharedSkillReport } from './resource-policy'

export async function loadInitialization(gateway: NativeGateway): Promise<GatewayResult<NativeInitializationStatus>> {
  if (!gateway.getInitializationStatus || !gateway.recoverInterruptedInitialization) return { ok: false, error: { code: 'unsupported', params: {} } }
  const result = await gateway.getInitializationStatus()
  // 修改过原生资源的中断必须等待确认；其余阶段按恢复策略继续。 / Interrupted native mutations await confirmation; other stages follow recovery policy.
  if (!result.ok || result.value.status === 'done' || result.value.status === 'organize') return result
  return gateway.recoverInterruptedInitialization()
}

export function setInitializationStage(gateway: NativeGateway, status: InitializationStatus, backupId?: string) {
  return gateway.setInitializationStatus
    ? gateway.setInitializationStatus({ status, backupId })
    : Promise.resolve({ ok: false as const, error: { code: 'unsupported' as const, params: {} } })
}

export function initializationOrganizeOptions(input: {
  report: ScanReport
  sharedSkillReport?: SharedSkillScanReport
  selectedKinds: readonly ScanResourceKind[]
  sharedSkillsSelected: boolean
  adapters: AdapterRegistry
  sources: ResourceSourceRegistry
  gateway: NativeGateway
  resourcePolicies?: ResourcePolicies
  onBackupCreated: NonNullable<OrganizeWorkflowOptions['onBackupCreated']>
  onCompleted: (summaries: SessionLoadSummary[]) => void
}): OrganizeWorkflowOptions {
  const { selectedKinds, sharedSkillsSelected, adapters, sources, gateway } = input
  const policies = input.resourcePolicies ?? emptyResourcePolicies
  const report = filterOrganizeProtectedReport(input.report, policies)
  const sharedSkillReport = input.sharedSkillReport
    ? filterOrganizeProtectedSharedSkillReport(input.sharedSkillReport, policies)
    : undefined
  const sourceMode = sharedSkillsSelected ? 'move' : 'copy'
  const skillCandidates = [
    ...(adapters.get(report.agentId)?.createSkillOrganizeCandidates(report, selectedKinds.includes('skill') ? 'move' : 'copy').candidates ?? []),
    ...(sharedSkillReport?.agentsRootAvailable ? sources.get(sharedSkillReport.sourceId)?.createSkillOrganizeCandidates(sharedSkillReport, sourceMode).candidates ?? [] : []),
  ]
  const execute = async <T>(backupId: string, operation: () => Promise<GatewayResult<T>>): Promise<GatewayResult<T>> => {
    const stage = await setInitializationStage(gateway, 'organize', backupId)
    return stage.ok ? operation() : stage
  }
  return {
    onCreateBackup: async (skillPaths, instructionPaths) => {
      const stage = await setInitializationStage(gateway, 'backup')
      if (!stage.ok) return stage
      const backup = await createOrganizeBackup(report, selectedKinds, adapters, sources, gateway, sourceMode, skillPaths, instructionPaths, sharedSkillReport)
      if (!backup.ok) return backup
      const conflict = await setInitializationStage(gateway, 'conflictCheck', backup.value.backupId)
      return conflict.ok ? backup : conflict
    },
    onBackupCreated: input.onBackupCreated,
    onPrepareInstructions: selectedKinds.includes('instruction') ? () => prepareInstructions(report, adapters, gateway) : undefined,
    onOrganizeInstructions: selectedKinds.includes('instruction') ? (backup, prepared) => execute(backup.backupId, () => organizeInstructions(report, backup, prepared, adapters, gateway)) : undefined,
    onPrepareSkills: skillCandidates.length ? () => prepareSkillCandidates(skillCandidates, gateway) : undefined,
    onOrganizeSkills: skillCandidates.length ? (backup, prepared, decisions) => execute(backup.backupId, () => organizePreparedSkills({ backupId: backup.backupId, candidates: prepared.candidates, decisions: [...decisions] }, gateway)) : undefined,
    onPrepareResources: selectedKinds.some((kind) => ['mcp', 'plugin', 'apiKey'].includes(kind)) ? () => prepareResources(report, selectedKinds, adapters, gateway) : undefined,
    onOrganizeResources: selectedKinds.some((kind) => ['mcp', 'plugin', 'apiKey'].includes(kind)) ? (backup, prepared, decisions) => execute(backup.backupId, () => organizeResources(report, selectedKinds, backup, prepared, decisions, adapters, gateway)) : undefined,
    onOrganizationComplete: async (execution) => {
      const stage = await setInitializationStage(gateway, 'newInstruction')
      if (!stage.ok) return stage
      input.onCompleted(createSessionLoadSummaries(report, execution))
      return { ok: true, value: undefined }
    },
  }
}

export async function discoverInitializationAgents(gateway: NativeGateway, adapters: AdapterRegistry) {
  const stage = await setInitializationStage(gateway, 'findAgent')
  if (!stage.ok) return { kind: 'stageError' as const, error: stage.error }
  return { kind: 'discovery' as const, result: await findInstalledAgents(gateway, adapters) }
}
