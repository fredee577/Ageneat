import type { NativeBackupResult } from '../contracts/backup'
import type { NativeInstructionOrganizeResult, NativePrepareInstructionOrganizeResult } from '../contracts/instruction-organize'
import type { GatewayResult } from './ports/native-gateway'
import type { NativeOrganizeSkillsResult, NativePrepareSkillOrganizeResult, SkillConflictDecision } from '../contracts/skill-organize'
import type { NativePrepareResourceOrganizeResult, NativeResourceOrganizeResult, ResourceConflictDecision } from '../contracts/resource-organize'
import type { AppError } from '../contracts/app-error'
import type { OrganizeExecutionSummaryInput } from './session-load-summary'

type Setter<T> = (value: T | ((current: T) => T)) => void
export type OrganizeStageStatus = 'pending' | 'running' | 'done' | 'failed'
export const organizeStageKeys = ['conflictCheck', 'instruction', 'skill', 'plugin', 'mcp', 'apiKey'] as const
export type OrganizeStageKey = (typeof organizeStageKeys)[number]
type BackupStatus = OrganizeStageStatus

export interface OrganizeWorkflowOptions {
  onCreateBackup: (skillOriginalPaths?: readonly string[], instructionOriginalPaths?: readonly string[]) => Promise<GatewayResult<NativeBackupResult>>
  onBackupCreated?: (backup: NativeBackupResult) => void
  onPrepareInstructions?: () => Promise<GatewayResult<NativePrepareInstructionOrganizeResult>>
  onOrganizeInstructions?: (backup: NativeBackupResult, prepared: NativePrepareInstructionOrganizeResult) => Promise<GatewayResult<NativeInstructionOrganizeResult>>
  onPrepareSkills?: () => Promise<GatewayResult<NativePrepareSkillOrganizeResult>>
  onOrganizeSkills?: (backup: NativeBackupResult, prepared: NativePrepareSkillOrganizeResult, decisions: readonly SkillConflictDecision[]) => Promise<GatewayResult<NativeOrganizeSkillsResult>>
  onPrepareResources?: () => Promise<GatewayResult<NativePrepareResourceOrganizeResult>>
  onOrganizeResources?: (backup: NativeBackupResult, prepared: NativePrepareResourceOrganizeResult, decisions: readonly ResourceConflictDecision[]) => Promise<GatewayResult<NativeResourceOrganizeResult>>
  onOrganizationComplete?: (execution: OrganizeExecutionSummaryInput) => Promise<GatewayResult<void>>
}

export interface OrganizeWorkflowState {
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
}

export function createOrganizeWorkflow(options: OrganizeWorkflowOptions) {
  const { onCreateBackup, onBackupCreated, onPrepareInstructions, onOrganizeInstructions, onPrepareSkills, onOrganizeSkills, onPrepareResources, onOrganizeResources, onOrganizationComplete } = options
  let started = false
  let executing = false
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
  const snapshot = (): OrganizeWorkflowState => ({ status, error, result, stageStatuses, preparedInstructions, preparedSkills, skillDecisions, instructionResult, skillResult, preparedResources, resourceDecisions, resourceResult, preparationComplete, completed })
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
    const nextResult = await onCreateBackup(
      // 冲突的 remove 可覆盖原复制策略，因此所有待整理节点都先备份。 / Conflict removal may override copy behavior, so every candidate is backed up first.
      preparedSkillsForRun?.candidates.map((candidate) => candidate.originalPath),
      preparedInstructionsForRun?.candidates.map((candidate) => candidate.originalPath),
    )
    if (!nextResult.ok) {
      setError(nextResult.error)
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
    let completedInstructionResult: NativeInstructionOrganizeResult | null = null
    let completedSkillResult: NativeOrganizeSkillsResult | null = null
    let completedResourceResult: NativeResourceOrganizeResult | null = null
    if (onOrganizeInstructions && preparedInstructionsForRun) {
      setStageStatuses((current) => ({ ...current, instruction: 'running' }))
      const organizeResult = await onOrganizeInstructions(backup, preparedInstructionsForRun)
      if (organizeResult.ok) {
        completedInstructionResult = organizeResult.value
        setInstructionResult(organizeResult.value)
      } else {
        setError(organizeResult.error)
      }
      setStageStatuses((current) => ({
        ...current,
        instruction: organizeResult.ok ? 'done' : 'failed',
      }))
      if (!organizeResult.ok) return
    }
    if (onOrganizeSkills && preparedSkillsForRun) {
      setStageStatuses((current) => ({ ...current, skill: 'running' }))
      const skillResult = await onOrganizeSkills(backup, preparedSkillsForRun, Object.values(skillDecisionsForRun))
      if (skillResult.ok) {
        completedSkillResult = skillResult.value
        setSkillResult(skillResult.value)
      } else {
        setError(skillResult.error)
      }
      setStageStatuses((current) => ({ ...current, skill: skillResult.ok ? 'done' : 'failed' }))
      if (!skillResult.ok) return
    }
    if (onOrganizeResources && preparedResourcesForRun) {
      const hasPlugins = preparedResourcesForRun.plugins.length > 0
      const hasMcps = preparedResourcesForRun.mcps.length > 0
      const hasApiKeys = preparedResourcesForRun.apiKeys.length > 0
      setStageStatuses((current) => ({ ...current, plugin: hasPlugins ? 'running' : current.plugin, mcp: hasMcps ? 'running' : current.mcp, apiKey: hasApiKeys ? 'running' : current.apiKey }))
      const organizeResult = await onOrganizeResources(backup, preparedResourcesForRun, Object.values(resourceDecisionsForRun))
      if (organizeResult.ok) {
        completedResourceResult = organizeResult.value
        setResourceResult(organizeResult.value)
      } else {
        setError(organizeResult.error)
      }
      setStageStatuses((current) => ({ ...current, plugin: hasPlugins ? (organizeResult.ok ? 'done' : 'failed') : current.plugin, mcp: hasMcps ? (organizeResult.ok ? 'done' : 'failed') : current.mcp, apiKey: hasApiKeys ? (organizeResult.ok ? 'done' : 'failed') : current.apiKey }))
      if (!organizeResult.ok) return
    }
    // Done 页仅接收已成功执行的结果，避免将预检候选误显示为用户级变化。 / Done receives successful execution only, never preflight intent.
    const completion = await onOrganizationComplete?.({
      instructionResult: completedInstructionResult,
      preparedInstructions: preparedInstructionsForRun,
      preparedSkills: preparedSkillsForRun,
      resourceResult: completedResourceResult,
      skillResult: completedSkillResult,
    })
    if (completion && !completion.ok) {
      setError(completion.error)
      return
    }
    setCompleted(true)
  }

  const startPreparedWorkflow = async (
    preparedInstructionsForRun: NativePrepareInstructionOrganizeResult | null,
    preparedSkillsForRun: NativePrepareSkillOrganizeResult | null,
    preparedResourcesForRun: NativePrepareResourceOrganizeResult | null,
  ) => {
    const skillConflicts = preparedSkillsForRun?.conflicts ?? []
    const resourceConflicts = preparedResourcesForRun?.conflicts ?? []
    const hasConflicts = skillConflicts.length > 0 || resourceConflicts.length > 0
    // 每个冲突必须由用户明确决定，避免默认丢弃其中一方。 / Every conflict requires an explicit user decision; neither side is discarded by default.
    const nextSkillDecisions: Record<string, SkillConflictDecision> = {}
    const nextResourceDecisions: Record<string, ResourceConflictDecision> = {}
    setSkillDecisions(nextSkillDecisions)
    setResourceDecisions(nextResourceDecisions)

    // 预检仅确定候选项与冲突；备份必须先完成，用户再决定入库方式。 / Preflight only determines candidates and conflicts; back up before the user decides ingestion.
    const backup = await createBackupSnapshot(preparedInstructionsForRun, preparedSkillsForRun, preparedResourcesForRun)
    if (!backup) return
    if (hasConflicts) return
    setStageStatuses((current) => ({ ...current, conflictCheck: 'done' }))
    await organizePreparedResources(backup, preparedInstructionsForRun, preparedSkillsForRun, nextSkillDecisions, preparedResourcesForRun, nextResourceDecisions)
  }

  const start = async () => {
    if (started) return
    started = true
    if (!onPrepareInstructions && !onPrepareSkills && !onPrepareResources) {
      setPreparationComplete(true)
      await startPreparedWorkflow(null, null, null)
      return
    }
    await (async () => {
      const instructionPreparation = onPrepareInstructions ? await onPrepareInstructions() : null
      if (instructionPreparation && !instructionPreparation.ok) {
        setError(instructionPreparation.error)
        setStageStatuses((current) => ({ ...current, conflictCheck: 'failed' }))
        return
      }
      const skillPreparation = onPrepareSkills ? await onPrepareSkills() : null
      if (skillPreparation && !skillPreparation.ok) {
        setError(skillPreparation.error)
        setStageStatuses((current) => ({ ...current, conflictCheck: 'failed' }))
        return
      }
      const resourcePreparation = onPrepareResources ? await onPrepareResources() : null
      if (resourcePreparation && !resourcePreparation.ok) {
        setError(resourcePreparation.error)
        setStageStatuses((current) => ({ ...current, conflictCheck: 'failed' }))
        return
      }
      const preparedInstructionResult = instructionPreparation?.value ?? null
      const preparedSkillResult = skillPreparation?.value ?? null
      const preparedResourceResult = resourcePreparation?.value ?? null
      setPreparedInstructions(preparedInstructionResult)
      setPreparedSkills(preparedSkillResult)
      setPreparedResources(preparedResourceResult)
      setPreparationComplete(true)
      await startPreparedWorkflow(preparedInstructionResult, preparedSkillResult, preparedResourceResult)
    })()
  }

  const continueAfterConflicts = async () => {
    if (executing || stageStatuses.conflictCheck !== 'pending') return
    if (!result || (!preparedInstructions && !preparedSkills && !preparedResources)) return
    if (!hasCompleteConflictDecisions(preparedSkills, skillDecisions, preparedResources, resourceDecisions)) return
    setStageStatuses((current) => ({ ...current, conflictCheck: 'done' }))
    executing = true
    try {
      await organizePreparedResources(result, preparedInstructions, preparedSkills, skillDecisions, preparedResources, resourceDecisions)
    } finally { executing = false }
  }

  return {
    getSnapshot: () => current,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    start: async () => { try { await start() } catch { setError({ code: 'operationFailed', params: {} }); setStatus('failed') } },
    continueAfterConflicts: async () => { try { await continueAfterConflicts() } catch { setError({ code: 'operationFailed', params: {} }); setStatus('failed') } },
    dismissError: () => setError(null),
    changeResolution: (id: string, resolution: SkillConflictDecision['resolution']) => {
      if (executing || completed) return
      updateConflictResolution(id, resolution, preparedSkills, setSkillDecisions, preparedResources, setResourceDecisions)
    },
    changeNewName: (id: string, name: string) => {
      if (executing || completed) return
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
  const candidate = preparedResources.mcps.find((item) => mcpCandidateKey(item.originalPath, item.name) === candidateKey)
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

function mcpCandidateKey(originalPath: string, name: string): string {
  return `mcp:${originalPath}:${name}`
}

