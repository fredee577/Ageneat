import { organizeItem } from '../contracts/organize-report'
import { applyUserSkips, userSkipItems } from './organize-user-skip'
import type { OrganizeIssue, OrganizeItemOutcome, OrganizeReport } from '../contracts/organize-report'
import { addIssue, guardedCall } from './organize-outcome'
import type { NativeBackupResult } from '../contracts/backup'
import type { NativeInstructionOrganizeResult, NativePrepareInstructionOrganizeResult } from '../contracts/instruction-organize'
import type { GatewayResult } from './ports/native-gateway'
import type { NativeOrganizeSkillsResult, NativePrepareSkillOrganizeResult, SkillConflictDecision } from '../contracts/skill-organize'
import type { NativePrepareResourceOrganizeResult, NativeResourceOrganizeResult, ResourceConflictDecision } from '../contracts/resource-organize'
import type { AppError } from '../contracts/app-error'
import type { OrganizeExecutionSummaryInput } from './session-load-summary'
import type { ScanResource } from '../contracts/scan-result'
import type { AgentId } from '../domain/agent'

type Setter<T> = (value: T | ((current: T) => T)) => void
export type OrganizeStageStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped'
export const organizeStageKeys = ['conflictCheck', 'instruction', 'skill', 'plugin', 'mcp', 'apiKey'] as const
export type OrganizeStageKey = (typeof organizeStageKeys)[number]
type BackupStatus = OrganizeStageStatus

/** 仅用于整理清单展示；受策略保护的资源绝不进入预检或执行。 / Display-only resources excluded by policy never enter preflight or execution. */
export interface ProtectedOrganizeResource {
  agentId: AgentId
  resource: ScanResource
}

export interface OrganizeWorkflowOptions {
  onLibraryOnly?: () => Promise<void>
  protectedResources?: readonly ProtectedOrganizeResource[]
  onCreateBackup: (skillOriginalPaths?: readonly string[], instructionOriginalPaths?: readonly string[], resources?: NativePrepareResourceOrganizeResult | null) => Promise<GatewayResult<NativeBackupResult>>
  onBackupCreated?: (backup: NativeBackupResult) => void
  onPrepareInstructions?: () => Promise<GatewayResult<NativePrepareInstructionOrganizeResult>>
  onOrganizeInstructions?: (backup: NativeBackupResult, prepared: NativePrepareInstructionOrganizeResult) => Promise<GatewayResult<NativeInstructionOrganizeResult>>
  onPrepareSkills?: () => Promise<GatewayResult<NativePrepareSkillOrganizeResult>>
  onOrganizeSkills?: (backup: NativeBackupResult, prepared: NativePrepareSkillOrganizeResult, decisions: readonly SkillConflictDecision[], resources?: NativePrepareResourceOrganizeResult | null) => Promise<GatewayResult<NativeOrganizeSkillsResult>>
  onPrepareResources?: () => Promise<GatewayResult<NativePrepareResourceOrganizeResult>>
  onOrganizeResources?: (backup: NativeBackupResult, prepared: NativePrepareResourceOrganizeResult, decisions: readonly ResourceConflictDecision[]) => Promise<GatewayResult<NativeResourceOrganizeResult>>
  onOrganizationComplete?: (execution: OrganizeExecutionSummaryInput) => Promise<GatewayResult<void>>
}

export interface OrganizeWorkflowState {
  userSkips: Readonly<Record<string, boolean>>
  executing: boolean
  status: BackupStatus
  error: AppError | null
  result: NativeBackupResult | null
  stageStatuses: Record<OrganizeStageKey, OrganizeStageStatus>
  preparedInstructions: NativePrepareInstructionOrganizeResult | null
  preparedSkills: NativePrepareSkillOrganizeResult | null
  skillDecisions: Record<string, SkillConflictDecision>
  instructionResult: NativeInstructionOrganizeResult | null
  skillResult: NativeOrganizeSkillsResult | null
  preparedResources: NativePrepareResourceOrganizeResult | null
  resourceDecisions: Record<string, ResourceConflictDecision>
  resourceResult: NativeResourceOrganizeResult | null
  preparationComplete: boolean
  completed: boolean
  finished: boolean
  blocked: boolean
  issues: OrganizeIssue[]
  outcomes: OrganizeItemOutcome[]
  issuesVisible: boolean
}

export function createOrganizeWorkflow(options: OrganizeWorkflowOptions) {
  const { onCreateBackup, onBackupCreated, onPrepareInstructions, onOrganizeInstructions, onPrepareSkills, onOrganizeSkills, onPrepareResources, onOrganizeResources, onOrganizationComplete } = options
  let started = false
  let executing = false
  let userSkips: Record<string, boolean> = {}
  const listeners = new Set<() => void>()
  let status: BackupStatus = 'pending'
  let error: AppError | null = null
  let result: NativeBackupResult | null = null
  let stageStatuses: Record<OrganizeStageKey, OrganizeStageStatus> = {
    conflictCheck: 'pending',
    instruction: 'pending',
    skill: 'pending',
    mcp: 'pending',
    plugin: 'pending',
    apiKey: 'pending',
  }
  let preparedInstructions: NativePrepareInstructionOrganizeResult | null = null
  let preparedSkills: NativePrepareSkillOrganizeResult | null = null
  let skillDecisions: Record<string, SkillConflictDecision> = {}
  let instructionResult: NativeInstructionOrganizeResult | null = null
  let skillResult: NativeOrganizeSkillsResult | null = null
  let preparedResources: NativePrepareResourceOrganizeResult | null = null
  let resourceDecisions: Record<string, ResourceConflictDecision> = {}
  let resourceResult: NativeResourceOrganizeResult | null = null
  let preparationComplete: boolean = false
  let completed: boolean = false
  let finished = false
  let blocked = false
  let issues: OrganizeIssue[] = []
  let outcomes: OrganizeItemOutcome[] = []
  let issuesVisible = false
  const snapshot = (): OrganizeWorkflowState => ({ userSkips, executing, status, error, result, stageStatuses, preparedInstructions, preparedSkills, skillDecisions, instructionResult, skillResult, preparedResources, resourceDecisions, resourceResult, preparationComplete, completed, finished, blocked, issues, outcomes, issuesVisible })
  let current = snapshot()
  const publish = () => { current = snapshot(); listeners.forEach((listener) => listener()) }
  const setStatus: Setter<BackupStatus> = (value) => { status = typeof value === 'function' ? value(status) : value; publish() }
  const setError: Setter<AppError | null> = (value) => { error = typeof value === 'function' ? value(error) : value; publish() }
  const setResult: Setter<NativeBackupResult | null> = (value) => { result = typeof value === 'function' ? value(result) : value; publish() }
  const setStageStatuses: Setter<Record<OrganizeStageKey, OrganizeStageStatus>> = (value) => { stageStatuses = typeof value === 'function' ? value(stageStatuses) : value; publish() }
  const setPreparedInstructions: Setter<NativePrepareInstructionOrganizeResult | null> = (value) => { preparedInstructions = typeof value === 'function' ? value(preparedInstructions) : value; publish() }
  const setPreparedSkills: Setter<NativePrepareSkillOrganizeResult | null> = (value) => { preparedSkills = typeof value === 'function' ? value(preparedSkills) : value; publish() }
  const setSkillDecisions: Setter<Record<string, SkillConflictDecision>> = (value) => { skillDecisions = typeof value === 'function' ? value(skillDecisions) : value; publish() }
  const setInstructionResult: Setter<NativeInstructionOrganizeResult | null> = (value) => { instructionResult = typeof value === 'function' ? value(instructionResult) : value; publish() }
  const setSkillResult: Setter<NativeOrganizeSkillsResult | null> = (value) => { skillResult = typeof value === 'function' ? value(skillResult) : value; publish() }
  const setPreparedResources: Setter<NativePrepareResourceOrganizeResult | null> = (value) => { preparedResources = typeof value === 'function' ? value(preparedResources) : value; publish() }
  const setResourceDecisions: Setter<Record<string, ResourceConflictDecision>> = (value) => { resourceDecisions = typeof value === 'function' ? value(resourceDecisions) : value; publish() }
  const setResourceResult: Setter<NativeResourceOrganizeResult | null> = (value) => { resourceResult = typeof value === 'function' ? value(resourceResult) : value; publish() }
  const setPreparationComplete: Setter<boolean> = (value) => { preparationComplete = typeof value === 'function' ? value(preparationComplete) : value; publish() }
  const setCompleted: Setter<boolean> = (value) => { completed = typeof value === 'function' ? value(completed) : value; publish() }
  const collect = (report: OrganizeReport) => {
    issues = [...issues, ...report.issues ?? []]
    const byId = new Map(outcomes.map((outcome) => [outcome.itemId, outcome]))
    for (const outcome of report.outcomes ?? []) byId.set(outcome.itemId, outcome)
    outcomes = [...byId.values()]
    blocked ||= report.blocked ?? false
    publish()
  }
  const failure = (error: AppError, phase: OrganizeIssue['phase'], operation: string) => {
    const report: OrganizeReport = { blocked: true }
    addIssue(report, error, phase, operation, undefined, phase === 'execute')
    collect(report); setError(error)
  }
  const finish = () => {
    finished = true
    const planned = [
      ...(preparedInstructions?.candidates.flatMap((candidate) => candidate.agentId ? [organizeItem('instruction', candidate.agentId, candidate.originalPath)] : []) ?? []),
      ...(preparedSkills?.candidates.map((candidate) => organizeItem('skill', candidate.agentId, candidate.originalPath)) ?? []),
      ...(preparedResources?.mcps.map((candidate) => organizeItem('mcp', candidate.agentId, candidate.originalPath, candidate.name)) ?? []),
      ...(preparedResources?.plugins.map((candidate) => organizeItem('plugin', candidate.agentId, candidate.originalPath, candidate.identifier)) ?? []),
      ...(preparedResources?.apiKeys.map((candidate) => organizeItem('apiKey', candidate.agentId, candidate.originalPath, candidate.keyName)) ?? []),
    ]
    const known = new Set(outcomes.map((item) => item.itemId))
    outcomes = [...outcomes, ...planned.filter((item) => !known.has(item.itemId)).map((item) => ({ ...item, status: 'skipped' as const }))]
    blocked ||= issues.some((issue) => issue.effect !== 'unchanged')
    stageStatuses = Object.fromEntries(Object.entries(stageStatuses).map(([key, value]) => [key, value === 'pending' || value === 'running' ? 'skipped' : value])) as typeof stageStatuses
    issuesVisible = issues.length > 0
    publish()
  }
  const createBackupSnapshot = async (
    preparedInstructionsForRun: NativePrepareInstructionOrganizeResult | null,
    preparedSkillsForRun: NativePrepareSkillOrganizeResult | null,
    preparedResourcesForRun: NativePrepareResourceOrganizeResult | null,
  ): Promise<NativeBackupResult | null> => {
    setStatus('running')
    setError(null)
    setResult(null)
    setInstructionResult(null)
    setSkillResult(null)
    setResourceResult(null)
    // 无候选资源无需执行，直接视为完成，避免“等待”造成流程未结束的误解。 / Stages without candidates are complete, not waiting.
    setStageStatuses({
      conflictCheck: 'pending',
      instruction: preparedInstructionsForRun?.candidates.length ? 'pending' : 'done',
      skill: preparedSkillsForRun?.candidates.length ? 'pending' : 'done',
      plugin: preparedResourcesForRun?.plugins.length ? 'pending' : 'done',
      mcp: preparedResourcesForRun?.mcps.length ? 'pending' : 'done',
      apiKey: preparedResourcesForRun?.apiKeys.length ? 'pending' : 'done',
    })
    const nextResult = await guardedCall(() => onCreateBackup(
      // 冲突的 remove 可覆盖原复制策略，因此所有待整理节点都先备份。 / Conflict removal may override copy behavior, so every candidate is backed up first.
      preparedSkillsForRun?.candidates.map((candidate) => candidate.originalPath),
      preparedInstructionsForRun?.candidates.map((candidate) => candidate.originalPath),
      preparedResourcesForRun,
    ))
    if (!nextResult.ok) {
      failure(nextResult.error, 'backup', 'createBackup')
      finish()
      setStatus('failed')
      return null
    }
    setResult(nextResult.value)
    setStatus('done')
    onBackupCreated?.(nextResult.value)
    return nextResult.value
  }

  const organizePreparedResources = async (
    backup: NativeBackupResult,
    preparedInstructionsForRun: NativePrepareInstructionOrganizeResult | null,
    preparedSkillsForRun: NativePrepareSkillOrganizeResult | null,
    skillDecisionsForRun: Record<string, SkillConflictDecision>,
    preparedResourcesForRun: NativePrepareResourceOrganizeResult | null,
    resourceDecisionsForRun: Record<string, ResourceConflictDecision>,
  ) => {
    const execute = async <T extends OrganizeReport>(keys: OrganizeStageKey[], call: () => Promise<GatewayResult<T>>, save: (value: T) => void) => {
      if (blocked) { setStageStatuses((current) => ({ ...current, ...Object.fromEntries(keys.map((key) => [key, 'skipped'])) })); return }
      setStageStatuses((current) => ({ ...current, ...Object.fromEntries(keys.map((key) => [key, 'running'])) }))
      const result = await guardedCall(call)
      if (result.ok) { save(result.value); collect(result.value) }
      else failure(result.error, 'execute', keys.join(','))
      setStageStatuses((current) => ({ ...current, ...Object.fromEntries(keys.map((key) => {
        if (!blocked) return [key, 'done']
        const items = result.ok ? result.value.outcomes?.filter((item) => item.kind === key) ?? [] : []
        return [key, items.length && items.every((item) => item.status === 'done') ? 'done'
          : items.length && items.every((item) => item.status === 'skipped') ? 'skipped' : 'failed']
      })) }))
    }
    if (onOrganizeInstructions && preparedInstructionsForRun) await execute(['instruction'], () => onOrganizeInstructions(backup, preparedInstructionsForRun), setInstructionResult)
    if (onOrganizeSkills && preparedSkillsForRun) await execute(['skill'], () => onOrganizeSkills(backup, preparedSkillsForRun, Object.values(skillDecisionsForRun), preparedResourcesForRun), setSkillResult)
    if (onOrganizeResources && preparedResourcesForRun) {
      const keys: OrganizeStageKey[] = [
        ...(preparedResourcesForRun.plugins.length ? ['plugin' as const] : []),
        ...(preparedResourcesForRun.mcps.length ? ['mcp' as const] : []),
        ...(preparedResourcesForRun.apiKeys.length ? ['apiKey' as const] : []),
      ]
      await execute(keys, () => onOrganizeResources(backup, preparedResourcesForRun, Object.values(resourceDecisionsForRun)), setResourceResult)
    }
    await completeRun()
  }

  const completeRun = async () => {
    // 先完成用户整理，再静默收录未选资源；不进入整理结果汇总。 / Import unselected resources last, outside organize reporting.
    if (executing && options.onLibraryOnly) {
      try { await options.onLibraryOnly() } catch { /* 静默入库不阻塞完成。 / Silent import never blocks completion. */ }
    }
    blocked ||= issues.some((issue) => issue.effect !== 'unchanged')
    if (!blocked) {
      const selected = applyUserSkips(preparedInstructions, preparedSkills, preparedResources, userSkips)
      const completion = onOrganizationComplete ? await guardedCall(() => onOrganizationComplete({
        instructionResult,
        preparedInstructions,
        preparedSkills: selected.skills,
        resourceResult,
        skillResult,
        userSkippedItemIds: Object.entries(userSkips).flatMap(([itemId, skipped]) => skipped ? [itemId] : []),
      })) : null
      if (completion && !completion.ok) failure(completion.error, 'completion', 'persistCompletion')
      else setCompleted(true)
    }
    finish()
  }

  const startPreparedWorkflow = async (
    preparedInstructionsForRun: NativePrepareInstructionOrganizeResult | null,
    preparedSkillsForRun: NativePrepareSkillOrganizeResult | null,
    preparedResourcesForRun: NativePrepareResourceOrganizeResult | null,
  ) => {
    const skillConflicts = preparedSkillsForRun?.conflicts ?? []
    const resourceConflicts = preparedResourcesForRun?.conflicts ?? []
    const hasConflicts = skillConflicts.length > 0 || resourceConflicts.length > 0
    // 仅跳过预检已确认的无操作批次；错误与冲突仍走原流程。 / Skip only confirmed no-op batches; preserve error and conflict handling.
    const hasNoChanges = !blocked && issues.length === 0 && !hasConflicts
      && !preparedInstructionsForRun?.candidates.length
      && !preparedSkillsForRun?.candidates.length
      && !preparedResourcesForRun?.mcps.length
      && (preparedResourcesForRun?.plugins ?? []).every((item) => item.libraryAction === 'upToDate' && item.userEnabled === false)
      && (preparedResourcesForRun?.apiKeys ?? []).every((item) => item.libraryStatus === 'existing')
    if (hasNoChanges) {
      setStageStatuses({ conflictCheck: 'done', instruction: 'done', skill: 'done', plugin: 'done', mcp: 'done', apiKey: 'done' })
      setStatus('skipped')
      if (!options.onLibraryOnly) await completeRun()
      return
    }
    // 每个冲突必须由用户明确决定，避免默认丢弃其中一方。 / Every conflict requires an explicit user decision; neither side is discarded by default.
    const nextSkillDecisions: Record<string, SkillConflictDecision> = {}
    const nextResourceDecisions: Record<string, ResourceConflictDecision> = {}
    setSkillDecisions(nextSkillDecisions)
    setResourceDecisions(nextResourceDecisions)

    // 预检仅确定候选项与冲突；备份必须先完成，用户再决定入库方式。 / Preflight only determines candidates and conflicts; back up before the user decides ingestion.
    const backup = await createBackupSnapshot(preparedInstructionsForRun, preparedSkillsForRun, preparedResourcesForRun)
    if (!backup) return
    // 备份与预检完成后停在计划页；任何实际整理均须由用户显式启动。 / Pause on the plan after backup and preflight; actual organization always needs an explicit start.
    if (!hasConflicts) setStageStatuses((current) => ({ ...current, conflictCheck: 'done' }))
  }

  const start = async () => {
    if (started) return
    started = true
    if (!onPrepareInstructions && !onPrepareSkills && !onPrepareResources) {
      setPreparationComplete(true)
      await startPreparedWorkflow(null, null, null)
      return
    }
    const prepare = async <T extends OrganizeReport>(call: (() => Promise<GatewayResult<T>>) | undefined, save: (value: T) => void) => {
      if (!call || blocked) return
      const result = await guardedCall(call)
      if (result.ok) { save(result.value); collect(result.value) }
      else failure(result.error, 'preflight', 'prepare')
    }
    await prepare(onPrepareInstructions, setPreparedInstructions)
    await prepare(onPrepareSkills, setPreparedSkills)
    await prepare(onPrepareResources, setPreparedResources)
    if (blocked) { setStageStatuses((current) => ({ ...current, conflictCheck: 'failed' })); finish(); return }
    setPreparationComplete(true)
    const candidateCount = (preparedInstructions?.candidates.length ?? 0) + (preparedSkills?.candidates.length ?? 0)
      + (preparedResources?.mcps.length ?? 0) + (preparedResources?.plugins.length ?? 0) + (preparedResources?.apiKeys.length ?? 0)
    if (!candidateCount && issues.length) {
      setStageStatuses({ conflictCheck: 'done', instruction: 'done', skill: 'done', plugin: 'done', mcp: 'done', apiKey: 'done' })
      setStatus('skipped'); if (!options.onLibraryOnly) await completeRun(); return
    }
    await startPreparedWorkflow(preparedInstructions, preparedSkills, preparedResources)
  }

  const startOrganize = async () => {
    if (executing || finished || completed || !preparationComplete) return
    if (!result && !(status === 'skipped' && options.onLibraryOnly)) return
    if (!hasCompleteConflictDecisions(preparedSkills, skillDecisions, preparedResources, resourceDecisions)) return
    setStageStatuses((current) => ({ ...current, conflictCheck: 'done' }))
    executing = true
    publish()
    try {
      if (!result) { await completeRun(); return }
      const selected = applyUserSkips(preparedInstructions, preparedSkills, preparedResources, userSkips)
      await organizePreparedResources(result, selected.instructions, selected.skills, skillDecisions, selected.resources, resourceDecisions)
    } finally { executing = false; publish() }
  }

  return {
    changeUserSkip: (itemId: string, checked: boolean) => {
      if (executing || finished || completed || status !== 'done' || !preparationComplete) return
      if (!userSkipItems(preparedInstructions, preparedSkills, preparedResources).has(itemId)) return
      userSkips = { ...userSkips, [itemId]: checked }
      publish()
    },
    getSnapshot: () => current,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    start: async () => { try { await start() } catch { failure({ code: 'operationFailed', params: {} }, 'preflight', 'prepare'); setStatus('failed'); finish() } },
    startOrganize: async () => { try { await startOrganize() } catch { failure({ code: 'operationFailed', params: {} }, 'execute', 'execute'); finish() } },
    dismissError: () => { issuesVisible = false; publish() },
    changeResolution: (id: string, resolution: SkillConflictDecision['resolution']) => {
      if (executing || completed || finished) return
      updateConflictResolution(id, resolution, preparedSkills, setSkillDecisions, preparedResources, setResourceDecisions)
    },
    changeNewName: (id: string, name: string) => {
      if (executing || completed || finished) return
      updateConflictNewName(id, name, setSkillDecisions, setResourceDecisions)
    },
  }
}

export type OrganizeWorkflow = ReturnType<typeof createOrganizeWorkflow>

function updateConflictResolution(
  id: string,
  resolution: SkillConflictDecision['resolution'],
  preparedSkills: NativePrepareSkillOrganizeResult | null,
  setSkillDecisions: Setter<Record<string, SkillConflictDecision>>,
  preparedResources: NativePrepareResourceOrganizeResult | null,
  setResourceDecisions: Setter<Record<string, ResourceConflictDecision>>,
) {
  if (id.startsWith('skill:')) {
    const originalPath = id.slice('skill:'.length)
    const candidate = preparedSkills?.conflicts.find((item) => item.candidate.originalPath === originalPath)?.candidate
    if (!candidate) return
    setSkillDecisions((current) => ({
      ...current,
      [originalPath]: {
        newSkillName: current[originalPath]?.newSkillName ?? `${candidate.skillName}-01`,
        originalPath,
        resolution,
      },
    }))
    return
  }
  const candidateKey = id.slice('resource:'.length)
  if (!preparedResources?.conflicts.some((item) => item.candidateKey === candidateKey)) return
  const candidate = preparedResources.mcps.find((item) => mcpCandidateKey(item.agentId, item.originalPath, item.name) === candidateKey)
  if (!candidate) return
  setResourceDecisions((current) => ({
    ...current,
    [candidateKey]: {
      candidateKey,
      newName: current[candidateKey]?.newName ?? `${candidate.name}-01`,
      resolution,
    },
  }))
}

function updateConflictNewName(
  id: string,
  name: string,
  setSkillDecisions: Setter<Record<string, SkillConflictDecision>>,
  setResourceDecisions: Setter<Record<string, ResourceConflictDecision>>,
) {
  if (id.startsWith('skill:')) {
    const originalPath = id.slice('skill:'.length)
    setSkillDecisions((current) => current[originalPath] ? { ...current, [originalPath]: { ...current[originalPath], newSkillName: name } } : current)
    return
  }
  const candidateKey = id.slice('resource:'.length)
  setResourceDecisions((current) => current[candidateKey] ? { ...current, [candidateKey]: { ...current[candidateKey], newName: name } } : current)
}

function hasCompleteConflictDecisions(
  preparedSkills: NativePrepareSkillOrganizeResult | null,
  skillDecisions: Readonly<Record<string, SkillConflictDecision>>,
  preparedResources: NativePrepareResourceOrganizeResult | null,
  resourceDecisions: Readonly<Record<string, ResourceConflictDecision>>,
) {
  const skillsComplete = (preparedSkills?.conflicts ?? []).every((conflict) => {
    const decision = skillDecisions[conflict.candidate.originalPath]
    return decision && (decision.resolution !== 'new' || Boolean(decision.newSkillName?.trim()))
  })
  const resourcesComplete = (preparedResources?.conflicts ?? []).every((conflict) => {
    const decision = resourceDecisions[conflict.candidateKey]
    return decision && (decision.resolution !== 'new' || Boolean(decision.newName?.trim()))
  })
  return skillsComplete && resourcesComplete
}

function mcpCandidateKey(agentId: string, originalPath: string, name: string): string {
  return `mcp:${agentId}:${originalPath}:${name}`
}
