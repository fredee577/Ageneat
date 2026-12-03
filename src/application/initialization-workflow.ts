import { createInitialAgentLocks } from './create-initial-agent-locks'
import { importUnselectedResources } from './library-only'
import { organizeItem } from '../contracts/organize-report'
import { addIssue } from './organize-outcome'
import { findInstalledAgents, saveDiscoveredAgents } from './find-installed-agents'
import { onlyMissingConfigRoots, type ScanState } from './scan-workflow'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import type { AdapterRegistry, ResourceSourceRegistry } from './ports/adapter-registry'
import type { InitializationStatus, NativeInitializationStatus } from '../contracts/initialization'
import type { ScanReport, ScanResourceKind } from '../contracts/scan-result'
import type { AgentId, ExecutableAgentId } from '../domain/agent'
import type { SharedSkillScanReport } from '../contracts/shared-skill-source'
import type { ResourcePolicies } from '../contracts/resource-policy'
import type { OrganizeWorkflowOptions, ProtectedOrganizeResource } from './organize-workflow'
import { createOrganizeBatchBackup } from './create-user-backup'
import { prepareBatchInstructions, organizeBatchInstructions } from './organize-instructions'
import { prepareBatchResources, organizeBatchResources } from './organize-resources'
import { prepareSkillCandidates, organizeBatchSkills } from './organize-skills'
import { createBatchSessionLoadSummaries, refreshInstructionSummaries, type SessionLoadSummary } from './session-load-summary'
import { createInitialPresets, type InitialPresetSummary } from './create-initial-presets'
import { emptyResourcePolicies, filterOrganizeDisabledReport, filterOrganizeDisabledSharedSkillReport, resolveResourcePolicy } from './resource-policy'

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

export async function completeInitializationWithSharedSkills(gateway: Pick<NativeGateway, 'completeInitialization' | 'initializeSharedSkills'>): Promise<GatewayResult<void>> {
  if (!gateway.completeInitialization) return { ok: false, error: { code: 'unsupported', params: {} } }
  try {
    if (gateway.initializeSharedSkills) {
      const result = await gateway.initializeSharedSkills()
      if (!result.ok) return result
    }
    return await gateway.completeInitialization()
  } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
}

export async function completeMissingRootInitialization(states: readonly ScanState[], gateway: Pick<NativeGateway, 'completeInitialization' | 'initializeSharedSkills'>): Promise<GatewayResult<void>> {
  if (!onlyMissingConfigRoots(states)) return { ok: false, error: { code: 'preconditionFailed', params: {} } }
  if (!gateway.completeInitialization) return { ok: false, error: { code: 'unsupported', params: {} } }
  try { return await completeInitializationWithSharedSkills(gateway) }
  catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
}

export function initializationOrganizeOptions(input: {
  /** 未提供 participants 时使用此单 Agent 报告。 / Use this single-Agent report when participants is omitted. */
  report?: ScanReport
  selectedKinds?: readonly ScanResourceKind[]
  participants?: readonly { report: ScanReport, selectedKinds: readonly ScanResourceKind[] }[]
  sharedSkillReport?: SharedSkillScanReport
  sharedSkillsSelected: boolean
  adapters: AdapterRegistry
  sources: ResourceSourceRegistry
  gateway: NativeGateway
  resourcePolicies?: ResourcePolicies
  onBackupCreated: NonNullable<OrganizeWorkflowOptions['onBackupCreated']>
  instructionUnknownAgentIds?: readonly AgentId[]
  onCompleted: (summaries: SessionLoadSummary[]) => void
  onInitialPresetsCreated?: (summary: InitialPresetSummary) => void
}): OrganizeWorkflowOptions {
  const { sharedSkillsSelected, adapters, sources, gateway } = input
  const policies = input.resourcePolicies ?? emptyResourcePolicies
  const rawParticipants = input.participants ?? (input.report ? [{ report: input.report, selectedKinds: input.selectedKinds ?? [] }] : [])
  const participants = rawParticipants.map(({ report, selectedKinds }) => ({ report: filterOrganizeDisabledReport(report, policies), selectedKinds }))
  // 策略保护项保留给计划页说明，但仅入库，不进入原生整理候选。 / Protected items are imported without native organization.
  const protectedResources: ProtectedOrganizeResource[] = rawParticipants.flatMap(({ report, selectedKinds }) => report.resources.flatMap((resource) => (
    selectedKinds.includes(resource.kind) && resolveResourcePolicy({ agentId: report.agentId, kind: resource.kind, resourceId: resource.id }, policies).access === 'readOnly'
      ? [{ agentId: report.agentId, resource }]
      : []
  )))
  const instructionParticipants = participants.filter((participant) => participant.selectedKinds.includes('instruction'))
  const resourceParticipants = participants.filter((participant) => participant.selectedKinds.some((kind) => ['mcp', 'plugin'].includes(kind)))
  const rawSharedSkillReport = input.sharedSkillReport
  const sharedSkillReport = rawSharedSkillReport
    ? filterOrganizeDisabledSharedSkillReport(rawSharedSkillReport, policies)
    : undefined
  if (rawSharedSkillReport && sharedSkillsSelected) {
    protectedResources.push(...rawSharedSkillReport.resources.flatMap((resource) => (
      resolveResourcePolicy({ agentId: rawSharedSkillReport.sourceId, kind: resource.kind, resourceId: resource.id }, policies).access === 'readOnly'
        ? [{ agentId: rawSharedSkillReport.sourceId, resource }]
        : []
    )))
  }
  const sourceMode = sharedSkillsSelected ? 'move' : 'copy'
  const skillCandidates = [
    ...participants.flatMap(({ report, selectedKinds }) => selectedKinds.includes('skill')
      ? adapters.get(report.agentId)?.createSkillOrganizeCandidates(report, 'move').candidates ?? [] : []),
    ...(sharedSkillsSelected && sharedSkillReport?.agentsRootAvailable ? sources.get(sharedSkillReport.sourceId)?.createSkillOrganizeCandidates(sharedSkillReport, sourceMode).candidates ?? [] : []),
  ]
  let preparedSkillsForDeferredSettings: import('../contracts/skill-organize').NativePrepareSkillOrganizeResult | undefined
  let preparedResourcesForDeferredSettings: import('../contracts/resource-organize').NativePrepareResourceOrganizeResult | undefined
  let skillExecution: import('../contracts/skill-organize').NativeOrganizeSkillsResult | undefined
  const deferredSettingsAgents = () => new Set(participants.flatMap(({ report }) => {
    const adapter = adapters.get(report.agentId)
    const hasDeferredSkill = preparedSkillsForDeferredSettings?.candidates.some((candidate) => candidate.agentId === report.agentId && candidate.removeSource) ?? false
    const hasResourceWrite = (preparedResourcesForDeferredSettings?.mcps.some((candidate) => candidate.agentId === report.agentId && !candidate.userSkip) ?? false)
      || (preparedResourcesForDeferredSettings?.plugins.some((candidate) => candidate.agentId === report.agentId && !candidate.userSkip && (candidate.userEnabled || candidate.libraryAction === 'register')) ?? false)
    return adapter?.mergeSkillSettingsIntoResourceWrite && hasDeferredSkill && hasResourceWrite ? [report.agentId] : []
  }))
  const execute = async <T>(backupId: string, operation: () => Promise<GatewayResult<T>>): Promise<GatewayResult<T>> => {
    const stage = await setInitializationStage(gateway, 'organize', backupId)
    return stage.ok ? operation() : stage
  }
  return {
    protectedResources,
    onLibraryOnly: async () => {
      // 只读资源仅入库，不进入整理、初始 Lock 或预设。 / Read-only resources import without organization, lock adoption or presets.
      const imports = rawParticipants.map(({ report, selectedKinds }) => ({
        selectedKinds: [] as ScanResourceKind[],
        report: { ...report, resources: report.resources.filter(resource => {
          const policy = resolveResourcePolicy({ agentId: report.agentId, kind: resource.kind, resourceId: resource.id }, policies)
          return policy.scan && policy.import && (policy.access === 'readOnly' || !selectedKinds.includes(resource.kind))
        }) },
      }))
      await importUnselectedResources(imports, sharedSkillsSelected ? undefined : sharedSkillReport, adapters, sources, gateway)
    },
    onCreateBackup: async (skillPaths, instructionPaths, preparedResources) => {
      const stage = await setInitializationStage(gateway, 'backup')
      if (!stage.ok) return stage
      const backup = await createOrganizeBatchBackup(participants.filter(item => item.selectedKinds.length > 0), adapters, sources, gateway, sourceMode, skillPaths, instructionPaths, sharedSkillReport, preparedResources ?? undefined)
      if (!backup.ok) return backup
      const conflict = await setInitializationStage(gateway, 'conflictCheck', backup.value.backupId)
      return conflict.ok ? backup : conflict
    },
    onBackupCreated: input.onBackupCreated,
    onPrepareInstructions: instructionParticipants.length ? () => prepareBatchInstructions(instructionParticipants.map((item) => item.report), adapters, gateway) : undefined,
    onOrganizeInstructions: instructionParticipants.length ? (backup, prepared) => execute(backup.backupId, () => organizeBatchInstructions(instructionParticipants.map((item) => item.report), backup, prepared, adapters, gateway)) : undefined,
    onPrepareSkills: skillCandidates.length ? async () => {
      const result = await prepareSkillCandidates(skillCandidates, gateway)
      if (result.ok) preparedSkillsForDeferredSettings = result.value
      return result
    } : undefined,
    onOrganizeSkills: skillCandidates.length ? async (backup, prepared, decisions, resources) => {
      preparedSkillsForDeferredSettings = prepared
      if (resources) preparedResourcesForDeferredSettings = resources
      const result = await execute(backup.backupId, () => organizeBatchSkills(participants.map((item) => item.report), backup, prepared, decisions, adapters, gateway, deferredSettingsAgents()))
      if (result.ok) skillExecution = result.value
      return result
    } : undefined,
    onPrepareResources: resourceParticipants.length ? async () => {
      const result = await prepareBatchResources(resourceParticipants, adapters, gateway)
      if (result.ok) preparedResourcesForDeferredSettings = result.value
      return result
    } : undefined,
    onOrganizeResources: resourceParticipants.length ? async (backup, prepared, decisions) => {
      // 仅衔接本轮已成功写入的配置，外部变更仍由快照校验阻断。 / Advance only settings committed by this run; snapshot checks still reject external changes.
      if (skillExecution?.settingsWrites?.length) {
        if (!gateway.readSourceSnapshots) return { ok: false, error: { code: 'unsupported', params: {} } }
        const writes = skillExecution.settingsWrites
        const latest = await gateway.readSourceSnapshots(writes.map((write) => ({ agentId: write.agentId, path: write.originalPath })))
        if (!latest.ok) return latest
        if (writes.some((write) => !latest.value.some((source) => source.agentId === write.agentId && source.path === write.originalPath && source.content === write.content))) return { ok: false, error: { code: 'preconditionFailed', params: { reason: 'sourceChanged' } } }
        const refresh = (source: import('../contracts/source-snapshot').SourceSnapshot) => latest.value.find((item) => item.agentId === source.agentId && item.path === source.path) ?? source
        prepared = { ...prepared, mcps: prepared.mcps.map((item) => ({ ...item, source: refresh(item.source) })), plugins: prepared.plugins.map((item) => ({ ...item, settings: refresh(item.settings) })) }
      }
      const deferred = deferredSettingsAgents()
      const unsafeAgents = new Set((skillExecution?.issues ?? []).filter((issue) => issue.effect !== 'unchanged').map((issue) => issue.agentId))
      const completedSkills = preparedSkillsForDeferredSettings ? {
        candidates: preparedSkillsForDeferredSettings.candidates.filter((candidate) => skillExecution?.outcomes?.some((outcome) => outcome.status === 'done' && outcome.itemId === organizeItem('skill', candidate.agentId, candidate.originalPath).itemId)),
        conflicts: [],
      } : undefined
      const safe = {
        mcps: prepared.mcps.filter((candidate) => !unsafeAgents.has(candidate.agentId)),
        plugins: prepared.plugins.filter((candidate) => !unsafeAgents.has(candidate.agentId)),
        conflicts: prepared.conflicts,
      }
      const result = await execute(backup.backupId, () => organizeBatchResources(resourceParticipants, backup, safe, decisions, adapters, gateway, completedSkills, deferred))
      if (result.ok) {
        const omitted = [
          ...prepared.mcps.filter((candidate) => unsafeAgents.has(candidate.agentId)).map((candidate) => organizeItem('mcp', candidate.agentId, candidate.originalPath, candidate.name)),
          ...prepared.plugins.filter((candidate) => unsafeAgents.has(candidate.agentId)).map((candidate) => organizeItem('plugin', candidate.agentId, candidate.originalPath, candidate.identifier)),
        ]
        ;(result.value.outcomes ??= []).push(...omitted.map((item) => ({ ...item, status: 'skipped' as const })))
        for (const candidate of completedSkills?.candidates ?? []) {
          if (!skillExecution?.deferredSettingsItemIds?.includes(organizeItem('skill', candidate.agentId, candidate.originalPath).itemId)) continue
          const settingsCompleted = result.value.outcomes?.some((outcome) => outcome.agentId === candidate.agentId && outcome.status === 'done' && (outcome.kind === 'mcp' || outcome.kind === 'plugin'))
          if (!settingsCompleted) addIssue(result.value, { code: 'operationFailed', params: { effect: 'partial', reason: 'deferredSettingsFailed' } }, 'execute', 'writeSettings', organizeItem('skill', candidate.agentId, candidate.originalPath))
        }
      }
      return result
    } : undefined,
    onOrganizationComplete: async (execution) => {
      const locks = await createInitialAgentLocks(participants.map(item => item.report), execution, adapters, gateway)
      if (!locks.ok) return locks
      const initialPresets = await createInitialPresets({
        execution,
        targetAgentIds: participants.filter(item => item.selectedKinds.length > 0).map((participant) => participant.report.agentId).filter((agentId): agentId is ExecutableAgentId => agentId !== 'agentsSharedSkills'),
      }, gateway)
      input.onInitialPresetsCreated?.(initialPresets)
      const stage = await setInitializationStage(gateway, 'newInstruction')
      if (!stage.ok) return stage
      input.onCompleted(await refreshInstructionSummaries(createBatchSessionLoadSummaries(rawParticipants.map((item) => item.report), execution, input.instructionUnknownAgentIds), adapters, gateway))
      return { ok: true, value: undefined }
    },
  }
}

export async function discoverInitializationAgents(gateway: NativeGateway, adapters: AdapterRegistry, config?: import('../contracts/agent-config').AgentConfig, cancelled: () => boolean = () => false) {
  const stage = await setInitializationStage(gateway, 'findAgent')
  if (!stage.ok) return { kind: 'stageError' as const, error: stage.error }
  const result = await findInstalledAgents(gateway, adapters, config)
  if (!result.ok || cancelled()) return { kind: 'discovery' as const, result }
  const saved = await saveDiscoveredAgents(gateway, result.value)
  return { kind: 'discovery' as const, result, saveError: saved.ok ? undefined : saved.error }
}
