import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isDevelopmentDiagnostics } from '../../../app/development-diagnostics'
import type { AgentId } from '../../../domain/agent'
import type { NativeBackupResult } from '../../../contracts/backup'
import type { InstructionConflictDecision, NativeInstructionOrganizeResult, NativePrepareInstructionOrganizeResult, PreparedInstructionCandidate } from '../../../contracts/instruction-organize'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { NativeOrganizeSkillsResult, NativePrepareSkillOrganizeResult, PreparedSkillCandidate, SkillConflictDecision } from '../../../contracts/skill-organize'
import type { NativePrepareResourceOrganizeResult, NativeResourceOrganizeResult, ResourceConflictDecision } from '../../../contracts/resource-organize'
import type { AppError } from '../../../contracts/app-error'
import type { OrganizeExecutionSummaryInput } from '../../../application/session-load-summary'
import { Button } from '../../components/button'
import { CollapsibleStage } from '../../components/collapsible-stage'

type BackupStatus = 'pending' | 'running' | 'done' | 'failed'
type OrganizeStageStatus = 'pending' | 'running' | 'done' | 'failed'
type ExecutionRowStatus = OrganizeStageStatus | 'skipped'

interface ExecutionRow {
  apiKey?: string | null
  cells: string[]
  id: string
  status: ExecutionRowStatus
}

const organizeStageKeys = ['conflictCheck', 'instruction', 'skill', 'plugin', 'mcp', 'apiKey'] as const
type OrganizeStageKey = (typeof organizeStageKeys)[number]

export function BackupStep({
  agentIds,
  apiKeyValues,
  onCreateBackup,
  onBackupCreated,
  onPrepareInstructions,
  onOrganizeInstructions,
  onPrepareSkills,
  onOrganizeSkills,
  onPrepareResources,
  onOrganizeResources,
  onRevealBackup,
  onContinueToNewInstruction,
  onOrganizationComplete,
}: {
  agentIds: readonly AgentId[]
  apiKeyValues: Readonly<Record<string, string | null>>
  onCreateBackup: (skillOriginalPaths?: readonly string[], instructionOriginalPaths?: readonly string[]) => Promise<GatewayResult<NativeBackupResult>>
  onBackupCreated?: (backup: NativeBackupResult) => void
  onPrepareInstructions?: () => Promise<GatewayResult<NativePrepareInstructionOrganizeResult>>
  onOrganizeInstructions?: (backup: NativeBackupResult, prepared: NativePrepareInstructionOrganizeResult, decisions: readonly InstructionConflictDecision[]) => Promise<GatewayResult<NativeInstructionOrganizeResult>>
  onPrepareSkills?: () => Promise<GatewayResult<NativePrepareSkillOrganizeResult>>
  onOrganizeSkills?: (backup: NativeBackupResult, prepared: NativePrepareSkillOrganizeResult, decisions: readonly SkillConflictDecision[]) => Promise<GatewayResult<NativeOrganizeSkillsResult>>
  onPrepareResources?: () => Promise<GatewayResult<NativePrepareResourceOrganizeResult>>
  onOrganizeResources?: (backup: NativeBackupResult, prepared: NativePrepareResourceOrganizeResult, decisions: readonly ResourceConflictDecision[]) => Promise<GatewayResult<NativeResourceOrganizeResult>>
  onRevealBackup: (path: string) => Promise<GatewayResult<void>>
  onContinueToNewInstruction: () => void
  onOrganizationComplete?: (execution: OrganizeExecutionSummaryInput) => Promise<void> | void
}) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<BackupStatus>('pending')
  const [error, setError] = useState<AppError | null>(null)
  const [result, setResult] = useState<NativeBackupResult | null>(null)
  const [stageStatuses, setStageStatuses] = useState<Record<OrganizeStageKey, OrganizeStageStatus>>({
    conflictCheck: 'pending',
    instruction: 'pending',
    skill: 'pending',
    mcp: 'pending',
    plugin: 'pending',
    apiKey: 'pending',
  })
  const [expanded, setExpanded] = useState(true)
  const [preparedInstructions, setPreparedInstructions] = useState<NativePrepareInstructionOrganizeResult | null>(null)
  const [instructionDecisions, setInstructionDecisions] = useState<Record<string, InstructionConflictDecision>>({})
  const [preparedSkills, setPreparedSkills] = useState<NativePrepareSkillOrganizeResult | null>(null)
  const [skillDecisions, setSkillDecisions] = useState<Record<string, SkillConflictDecision>>({})
  const [instructionResult, setInstructionResult] = useState<NativeInstructionOrganizeResult | null>(null)
  const [skillResult, setSkillResult] = useState<NativeOrganizeSkillsResult | null>(null)
  const [preparedResources, setPreparedResources] = useState<NativePrepareResourceOrganizeResult | null>(null)
  const [resourceDecisions, setResourceDecisions] = useState<Record<string, ResourceConflictDecision>>({})
  const [resourceResult, setResourceResult] = useState<NativeResourceOrganizeResult | null>(null)
  const [expandedExecutionStages, setExpandedExecutionStages] = useState({ instruction: true, skill: true, plugin: true, mcp: true, apiKey: true })
  // 预检结束后才判断空阶段，避免加载时误显示为无内容。 / Mark empty stages only after preflight finishes.
  const [preparationComplete, setPreparationComplete] = useState(false)
  const started = useRef(false)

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
      preparedSkillsForRun?.candidates.filter((candidate) => candidate.removeSource).map((candidate) => candidate.originalPath),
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
    instructionDecisionsForRun: Record<string, InstructionConflictDecision>,
    skillDecisionsForRun: Record<string, SkillConflictDecision>,
    preparedResourcesForRun: NativePrepareResourceOrganizeResult | null,
    resourceDecisionsForRun: Record<string, ResourceConflictDecision>,
  ) => {
    let completedInstructionResult: NativeInstructionOrganizeResult | null = null
    let completedSkillResult: NativeOrganizeSkillsResult | null = null
    let completedResourceResult: NativeResourceOrganizeResult | null = null
    if (onOrganizeInstructions && preparedInstructionsForRun) {
      setStageStatuses((current) => ({ ...current, instruction: 'running' }))
      const organizeResult = await onOrganizeInstructions(backup, preparedInstructionsForRun, Object.values(instructionDecisionsForRun))
      if (organizeResult.ok) {
        completedInstructionResult = organizeResult.value
        setInstructionResult(organizeResult.value)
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
      }
      setStageStatuses((current) => ({ ...current, plugin: hasPlugins ? (organizeResult.ok ? 'done' : 'failed') : current.plugin, mcp: hasMcps ? (organizeResult.ok ? 'done' : 'failed') : current.mcp, apiKey: hasApiKeys ? (organizeResult.ok ? 'done' : 'failed') : current.apiKey }))
      if (!organizeResult.ok) return
    }
    // Done 页仅接收已成功执行的结果，避免将预检候选误显示为用户级变化。 / Done receives successful execution only, never preflight intent.
    await onOrganizationComplete?.({
      instructionResult: completedInstructionResult,
      preparedInstructions: preparedInstructionsForRun,
      preparedSkills: preparedSkillsForRun,
      resourceResult: completedResourceResult,
      skillResult: completedSkillResult,
    })
  }

  const startPreparedWorkflow = async (
    preparedInstructionsForRun: NativePrepareInstructionOrganizeResult | null,
    preparedSkillsForRun: NativePrepareSkillOrganizeResult | null,
    preparedResourcesForRun: NativePrepareResourceOrganizeResult | null,
  ) => {
    const instructionConflicts = preparedInstructionsForRun?.conflicts ?? []
    const skillConflicts = preparedSkillsForRun?.conflicts ?? []
    const resourceConflicts = preparedResourcesForRun?.conflicts ?? []
    const hasConflicts = instructionConflicts.length > 0 || skillConflicts.length > 0 || resourceConflicts.length > 0
    const nextInstructionDecisions = Object.fromEntries(instructionConflicts.map((conflict) => [conflict.candidate.originalPath, {
      originalPath: conflict.candidate.originalPath,
      resolution: 'skip' as const,
    }]))
    const nextSkillDecisions = Object.fromEntries(skillConflicts.map((conflict) => [conflict.candidate.originalPath, {
      originalPath: conflict.candidate.originalPath,
      resolution: 'skip' as const,
    }]))
    const nextResourceDecisions = Object.fromEntries(resourceConflicts.map((conflict) => [conflict.candidateKey, {
      candidateKey: conflict.candidateKey,
      resolution: 'skip' as const,
    }]))
    setInstructionDecisions(nextInstructionDecisions)
    setSkillDecisions(nextSkillDecisions)
    setResourceDecisions(nextResourceDecisions)

    // 预检仅确定候选项与冲突；备份必须先完成，用户再决定入库方式。 / Preflight only determines candidates and conflicts; back up before the user decides ingestion.
    const backup = await createBackupSnapshot(preparedInstructionsForRun, preparedSkillsForRun, preparedResourcesForRun)
    if (!backup) return
    if (hasConflicts) return
    setStageStatuses((current) => ({ ...current, conflictCheck: 'done' }))
    await organizePreparedResources(backup, preparedInstructionsForRun, preparedSkillsForRun, nextInstructionDecisions, nextSkillDecisions, preparedResourcesForRun, nextResourceDecisions)
  }

  useEffect(() => {
    if (started.current) return
    started.current = true
    if (!onPrepareInstructions && !onPrepareSkills && !onPrepareResources) {
      setPreparationComplete(true)
      void startPreparedWorkflow(null, null, null)
      return
    }
    void (async () => {
      const instructionPreparation = onPrepareInstructions ? await onPrepareInstructions() : null
      if (instructionPreparation && !instructionPreparation.ok) {
        setStageStatuses((current) => ({ ...current, conflictCheck: 'failed' }))
        return
      }
      const skillPreparation = onPrepareSkills ? await onPrepareSkills() : null
      if (skillPreparation && !skillPreparation.ok) {
        setStageStatuses((current) => ({ ...current, conflictCheck: 'failed' }))
        return
      }
      const resourcePreparation = onPrepareResources ? await onPrepareResources() : null
      if (resourcePreparation && !resourcePreparation.ok) {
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
      void startPreparedWorkflow(preparedInstructionResult, preparedSkillResult, preparedResourceResult)
    })()
  }, [])

  const continueAfterConflicts = () => {
    if (!result || (!preparedInstructions && !preparedSkills && !preparedResources)) return
    setStageStatuses((current) => ({ ...current, conflictCheck: 'done' }))
    void organizePreparedResources(result, preparedInstructions, preparedSkills, instructionDecisions, skillDecisions, preparedResources, resourceDecisions)
  }

  const instructionRows = buildInstructionExecutionRows(
    preparedInstructions?.candidates ?? [],
    instructionDecisions,
    instructionResult,
    stageStatuses.instruction,
  )
  const skillRows = buildSkillExecutionRows(
    preparedSkills?.candidates ?? [],
    skillDecisions,
    skillResult,
    stageStatuses.skill,
  )
  const pluginRows = buildPluginExecutionRows(preparedResources?.plugins ?? [], resourceDecisions, resourceResult, stageStatuses.plugin)
  const mcpRows = buildMcpExecutionRows(preparedResources?.mcps ?? [], resourceDecisions, resourceResult, stageStatuses.mcp)
  const apiKeyRows = buildApiKeyExecutionRows(preparedResources?.apiKeys ?? [], apiKeyValues, resourceResult, stageStatuses.apiKey)
  const stageHasSecondaryContent: Record<OrganizeStageKey, boolean> = {
    conflictCheck: (preparedInstructions?.conflicts.length ?? 0) > 0 || (preparedSkills?.conflicts.length ?? 0) > 0 || (preparedResources?.conflicts.length ?? 0) > 0,
    instruction: instructionRows.length > 0,
    skill: skillRows.length > 0,
    plugin: pluginRows.length > 0,
    mcp: mcpRows.length > 0,
    apiKey: apiKeyRows.length > 0,
  }

  return <div className="organize-flow" aria-busy={status === 'running' || organizeStageKeys.some((stage) => stageStatuses[stage] === 'running')}>
    <CollapsibleStage
      className={`backup-step is-${status}`}
      collapseLabel={t('backup.collapse')}
      description={t('backup.description')}
      expandLabel={t('backup.expand')}
      expanded={expanded}
      onExpandedChange={setExpanded}
      status={<StageIndicator status={status} />}
      title={t('backup.title')}
      titleLevel="h1"
    >
      <div className="execution-result-table is-backup" role="status">
        <div className="execution-result-row is-header">
          <span>{t('backup.columns.agent')}</span>
          <span>{t('backup.columns.path')}</span>
          <span>{t('backup.columns.status')}</span>
        </div>
        {agentIds.map((agentId) => {
          const agentResult = result?.agentBackups.find((backup) => backup.agentId === agentId)
          return <div className="execution-result-row" key={agentId}>
            <span>{t(`backup.agents.${agentId}`)}</span>
            {agentResult
              ? <Button className="backup-path" onClick={() => void onRevealBackup(agentResult.backupPath)} variant="text">{agentResult.backupPath}</Button>
              : <span className="backup-path">—</span>}
            <span className={`execution-result-status is-${status}`}>
              {status === 'running' && <span aria-hidden="true" className="backup-spinner" />}
              {status === 'done' && <span aria-hidden="true">✓</span>}
              {t(`backup.status.${status}`)}
            </span>
          </div>
        })}
      </div>
      {status === 'failed' && <div className="backup-retry">
        <p className="backup-error" role="alert">{t('backup.failed')}</p>
        {isDevelopmentDiagnostics && error && <pre className="backup-diagnostic">{formatDiagnostic(error)}</pre>}
        <Button className="backup-confirm-button" onClick={() => void startPreparedWorkflow(preparedInstructions, preparedSkills, preparedResources)}>{t('backup.retry')}</Button>
      </div>}
    </CollapsibleStage>
    <div className="organize-stage-list">
      {organizeStageKeys.map((stage) => {
        const rows = stage === 'instruction' ? instructionRows : stage === 'skill' ? skillRows : stage === 'plugin' ? pluginRows : stage === 'mcp' ? mcpRows : stage === 'apiKey' ? apiKeyRows : []
        const isExecutionStage = stage === 'instruction' || stage === 'skill' || stage === 'plugin' || stage === 'mcp' || stage === 'apiKey'
        const isExpanded = isExecutionStage ? expandedExecutionStages[stage] : false
        const hasConflicts = stage === 'conflictCheck' && ((preparedInstructions?.conflicts.length ?? 0) > 0 || (preparedSkills?.conflicts.length ?? 0) > 0 || (preparedResources?.conflicts.length ?? 0) > 0) && status === 'done' && stageStatuses.conflictCheck === 'pending'
        const hasFailure = stage === 'instruction' && stageStatuses.instruction === 'failed'
        const hasContent = (isExecutionStage && rows.length > 0) || hasFailure || hasConflicts
        return <CollapsibleStage
          className={`is-${stageStatuses[stage]}`}
          collapseLabel={t('backup.collapse')}
          expandLabel={t('backup.expand')}
          expanded={isExecutionStage && rows.length > 0 ? isExpanded : undefined}
          key={stage}
          onExpandedChange={isExecutionStage && rows.length > 0 ? (nextExpanded) => setExpandedExecutionStages((current) => ({ ...current, [stage]: nextExpanded })) : undefined}
          status={<StageIndicator isEmpty={preparationComplete && !stageHasSecondaryContent[stage]} status={stageStatuses[stage]} />}
          title={t(`organizeStages.${stage}`)}
        >
        {hasContent && <>
        {isExecutionStage && rows.length > 0 && <ExecutionResultTable kind={stage} rows={rows} />}
        {hasFailure && <div className="organize-stage-error" role="alert">
          <p>{t('organizeStages.failed')}</p>
          <Button className="organize-stage-retry" disabled={!result} onClick={() => result && void organizePreparedResources(result, preparedInstructions, preparedSkills, instructionDecisions, skillDecisions, preparedResources, resourceDecisions)}>{t('backup.retry')}</Button>
        </div>}
        {hasConflicts && <div className="skill-conflict-list">
          {preparedInstructions?.conflicts.map((conflict) => {
            const decision = instructionDecisions[conflict.candidate.originalPath]
            return <div className="skill-conflict" key={conflict.candidate.originalPath}>
              <p>Instruction · {conflict.candidate.originalPath}</p>
              <div>
                {(['skip', 'replace', 'new'] as const).map((resolution) => <button key={resolution} onClick={() => setInstructionDecisions((current) => ({ ...current, [conflict.candidate.originalPath]: { ...current[conflict.candidate.originalPath], resolution } }))} type="button">{resolution}</button>)}
                {decision?.resolution === 'new' && <input aria-label="New Instruction name" onChange={(event) => setInstructionDecisions((current) => ({ ...current, [conflict.candidate.originalPath]: { ...current[conflict.candidate.originalPath], newModuleName: event.target.value } }))} placeholder="new-instruction-name" value={decision.newModuleName ?? ''} />}
              </div>
            </div>
          })}
          {preparedSkills?.conflicts.map((conflict) => {
            const decision = skillDecisions[conflict.candidate.originalPath]
            return <div className="skill-conflict" key={conflict.candidate.originalPath}>
              <p>{conflict.candidate.skillName} · {conflict.candidate.originalPath}</p>
              <div>
                {(['skip', 'replace', 'new'] as const).map((resolution) => <button key={resolution} onClick={() => setSkillDecisions((current) => ({ ...current, [conflict.candidate.originalPath]: { ...current[conflict.candidate.originalPath], resolution } }))} type="button">{resolution}</button>)}
                {decision?.resolution === 'new' && <input aria-label="New Skill name" onChange={(event) => setSkillDecisions((current) => ({ ...current, [conflict.candidate.originalPath]: { ...current[conflict.candidate.originalPath], newSkillName: event.target.value } }))} placeholder="new-skill-name" value={decision.newSkillName ?? ''} />}
              </div>
            </div>
          })}
          {preparedResources?.conflicts.map((conflict) => {
            const decision = resourceDecisions[conflict.candidateKey]
            return <div className="skill-conflict" key={conflict.candidateKey}>
              <p>{conflict.kind.toUpperCase()} · {conflict.name}</p>
              <div>
                {(['skip', 'replace', 'new'] as const).map((resolution) => <button key={resolution} onClick={() => setResourceDecisions((current) => ({ ...current, [conflict.candidateKey]: { ...current[conflict.candidateKey], candidateKey: conflict.candidateKey, resolution } }))} type="button">{resolution}</button>)}
                {decision?.resolution === 'new' && <input aria-label={`New ${conflict.kind} name`} onChange={(event) => setResourceDecisions((current) => ({ ...current, [conflict.candidateKey]: { ...current[conflict.candidateKey], newName: event.target.value } }))} placeholder={`new-${conflict.kind}-name`} value={decision.newName ?? ''} />}
              </div>
            </div>
          })}
          <Button className="backup-confirm-button" onClick={continueAfterConflicts}>{t('backup.retry')}</Button>
        </div>}
        </>}
      </CollapsibleStage>
      })}
    </div>
    {status === 'done' && organizeStageKeys.every((stage) => stageStatuses[stage] === 'done') && <div className="organize-complete-footer">
      <div className="organize-next-step">
      <Button className="organize-next-button" onClick={onContinueToNewInstruction}>
        <img alt="" className="organize-next-icon" src="/asset/shiningstar.svg" />{t('organizeStages.nextInstruction')}
      </Button>
      </div>
    </div>}
  </div>
}

function ExecutionResultTable({ kind, rows }: { kind: 'instruction' | 'skill' | 'plugin' | 'mcp' | 'apiKey', rows: readonly ExecutionRow[] }) {
  const { t } = useTranslation()
  const headers = kind === 'instruction'
    ? [t('organizeStages.execution.fileName'), t('organizeStages.execution.from'), t('organizeStages.execution.moduleTransform'), t('organizeStages.execution.action')]
    : kind === 'skill'
      ? [t('organizeStages.execution.name'), t('organizeStages.execution.scope'), t('organizeStages.execution.type'), t('organizeStages.execution.from'), t('organizeStages.execution.action')]
      : kind === 'apiKey'
        ? [t('organizeStages.execution.apiKey'), t('organizeStages.execution.url')]
        : [t('organizeStages.execution.name'), t('organizeStages.execution.from'), t('organizeStages.execution.userState')]
  return <div className={`execution-result-table is-${kind}`} role="status">
    <div className="execution-result-row is-header">
      {headers.map((header) => <span key={header}>{header}</span>)}
      <span>{t('organizeStages.execution.status')}</span>
    </div>
    {rows.map((row) => <div className="execution-result-row" key={row.id}>
      {row.cells.map((cell, index) => kind === 'apiKey' && index === 0
        ? <ApiKeyValue apiKey={row.apiKey ?? null} key={`${row.id}-${index}`} maskedValue={cell} />
        : <span key={`${row.id}-${index}`} title={cell}>{cell}</span>)}
      <ExecutionRowStatus status={row.status} />
    </div>)}
  </div>
}

function ApiKeyValue({ apiKey, maskedValue }: { apiKey: string | null, maskedValue: string }) {
  const { t } = useTranslation()
  const [revealed, setRevealed] = useState(false)

  return <span className="api-key-value">
    {apiKey && <button
      aria-label={t(revealed ? 'scanReport.hideApiKey' : 'scanReport.revealApiKey')}
      className="api-key-toggle"
      onClick={() => setRevealed((current) => !current)}
      title={t(revealed ? 'scanReport.hideApiKey' : 'scanReport.revealApiKey')}
      type="button"
    >
      <ApiKeyVisibilityIcon hidden={revealed} />
    </button>}
    <span className="api-key-text">{revealed ? apiKey ?? maskedValue : maskedValue}</span>
  </span>
}

function ApiKeyVisibilityIcon({ hidden }: { hidden: boolean }) {
  return hidden ? (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="m3 3 18 18" />
      <path d="M10.6 10.7a2 2 0 0 0 2.7 2.7" />
      <path d="M9.9 5.2A10.9 10.9 0 0 1 12 5c5.2 0 8.7 4.2 10 7-0.5 1.1-1.3 2.3-2.4 3.4" />
      <path d="M6.6 6.6C4.5 8 3.2 10.2 2 12c1.3 2.8 4.8 7 10 7 1.6 0 3.1-.4 4.3-1" />
    </svg>
  ) : (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

function ExecutionRowStatus({ status }: { status: ExecutionRowStatus }) {
  const { t } = useTranslation()
  if (status === 'done') return <span className="execution-result-status is-done"><span aria-hidden="true">✓</span>{t('organizeStages.status.done')}</span>
  if (status === 'skipped') return <span className="execution-result-status is-skipped">{t('organizeStages.execution.skipped')}</span>
  if (status === 'failed') return <span className="execution-result-status is-failed">{t('organizeStages.status.failed')}</span>
  return <span className="execution-result-status">{t(`organizeStages.status.${status}`)}</span>
}

function buildInstructionExecutionRows(
  candidates: readonly PreparedInstructionCandidate[],
  decisions: Readonly<Record<string, InstructionConflictDecision>>,
  result: NativeInstructionOrganizeResult | null,
  stageStatus: OrganizeStageStatus,
): ExecutionRow[] {
  const completedModules = new Map(result?.modules.map((module) => [module.originalPath, module]) ?? [])
  return candidates.map((candidate) => {
    const resolution = decisions[candidate.originalPath]?.resolution
    const completedModule = completedModules.get(candidate.originalPath)
    const action = resolution ?? (candidate.sourceType === 'included' ? 'copy' : 'remove')
    return {
      id: candidate.originalPath,
      cells: [fileName(candidate.originalPath), 'claude-cli', completedModule?.moduleFileName ?? candidate.moduleFileName, action],
      status: executionStatus(stageStatus, Boolean(completedModule), action === 'skip'),
    }
  })
}

function buildSkillExecutionRows(
  candidates: readonly PreparedSkillCandidate[],
  decisions: Readonly<Record<string, SkillConflictDecision>>,
  result: NativeOrganizeSkillsResult | null,
  stageStatus: OrganizeStageStatus,
): ExecutionRow[] {
  const completedSkills = new Set(result?.skills.map((skill) => `${skill.agentId}:${skill.originalPath}`) ?? [])
  const entityRows: ExecutionRow[] = []
  const symlinkRows: ExecutionRow[] = []
  const targetRows: ExecutionRow[] = []

  for (const candidate of candidates) {
    const resolution = decisions[candidate.originalPath]?.resolution
    const key = `${candidate.agentId}:${candidate.originalPath}`
    const completed = completedSkills.has(key)
    const sourceAction = resolution ?? (candidate.expectedEntryType === 'symlink'
      ? candidate.removeSource ? 'remove' : 'skip'
      : candidate.sourceMode)
    const sourceRow: ExecutionRow = {
      id: candidate.originalPath,
      cells: [candidate.skillName, 'user', candidate.expectedEntryType, skillSourceName(candidate.agentId), sourceAction],
      status: executionStatus(stageStatus, completed, sourceAction === 'skip'),
    }

    if (candidate.expectedEntryType === 'directory') {
      entityRows.push(sourceRow)
      continue
    }

    symlinkRows.push(sourceRow)
    // 范围外目标单列展示，避免将本批实体重复记为一次入库。 / Only external targets get a row, avoiding duplicate imports for batch entities.
    if (candidate.entityScope === 'externalTarget' && sourceAction !== 'skip') {
      targetRows.push({
        id: `${candidate.originalPath}:target`,
        cells: [candidate.skillName, 'user', 'symlinkTarget', 'external', 'copy'],
        status: executionStatus(stageStatus, completed, false),
      })
    }
  }

  return [...entityRows, ...symlinkRows, ...targetRows]
}

function buildPluginExecutionRows(
  candidates: readonly NativePrepareResourceOrganizeResult['plugins'][number][],
  decisions: Readonly<Record<string, ResourceConflictDecision>>,
  result: NativeResourceOrganizeResult | null,
  stageStatus: OrganizeStageStatus,
): ExecutionRow[] {
  const completed = new Set(result?.plugins.map((plugin) => plugin.name) ?? [])
  return candidates.map((candidate) => {
    const key = `plugin:${candidate.originalPath}`
    const skipped = decisions[key]?.resolution === 'skip'
    return {
      id: key,
      cells: [candidate.name, 'claude-cli', skipped ? '—' : 'Disabled'],
      status: executionStatus(stageStatus, completed.has(candidate.name), skipped),
    }
  })
}

function buildMcpExecutionRows(
  candidates: readonly NativePrepareResourceOrganizeResult['mcps'][number][],
  decisions: Readonly<Record<string, ResourceConflictDecision>>,
  result: NativeResourceOrganizeResult | null,
  stageStatus: OrganizeStageStatus,
): ExecutionRow[] {
  const completed = new Set(result?.mcps.map((mcp) => mcp.name) ?? [])
  return candidates.map((candidate) => {
    const key = `mcp:${candidate.originalPath}:${candidate.name}`
    const skipped = decisions[key]?.resolution === 'skip'
    return {
      id: key,
      cells: [candidate.name, 'claude-cli', skipped ? '—' : 'Disabled'],
      status: executionStatus(stageStatus, completed.has(candidate.name), skipped),
    }
  })
}

function buildApiKeyExecutionRows(
  candidates: readonly NativePrepareResourceOrganizeResult['apiKeys'][number][],
  apiKeyValues: Readonly<Record<string, string | null>>,
  result: NativeResourceOrganizeResult | null,
  stageStatus: OrganizeStageStatus,
): ExecutionRow[] {
  const completed = new Map(result?.apiKeys.map((apiKey) => [apiKey.keyName, apiKey]) ?? [])
  return candidates.map((candidate) => {
    const organized = completed.get(candidate.keyName)
    return {
      apiKey: apiKeyValues[candidate.keyName] ?? null,
      id: candidate.keyName,
      cells: [organized?.maskedValue ?? candidate.maskedValue, organized?.baseUrl ?? '—'],
      status: executionStatus(stageStatus, Boolean(organized), false),
    }
  })
}

function executionStatus(stageStatus: OrganizeStageStatus, completed: boolean, skipped: boolean): ExecutionRowStatus {
  if (skipped) return 'skipped'
  if (stageStatus === 'running') return 'running'
  if (stageStatus === 'failed') return 'failed'
  if (stageStatus === 'done' && completed) return 'done'
  return 'pending'
}

function fileName(path: string): string {
  return path.split('/').filter(Boolean).at(-1) ?? path
}

function skillSourceName(agentId: AgentId): string {
  if (agentId === 'agentsSharedSkills') return '/.agents'
  if (agentId === 'claudeCli') return 'claude-cli'
  if (agentId === 'codexCli') return 'codex-cli'
  if (agentId === 'piAgent') return 'pi'
  return 'hermes'
}

function formatDiagnostic(error: AppError): string {
  return error.diagnostic ? `[${error.code}] ${error.diagnostic}` : `[${error.code}]`
}

function StageIndicator({ isEmpty = false, status }: { isEmpty?: boolean, status: OrganizeStageStatus }) {
  const { t } = useTranslation()
  if (isEmpty && status !== 'failed') return <span aria-label="No content" className="organize-stage-empty">—</span>
  if (status === 'running') return <span aria-label={t('organizeStages.status.running')} className="backup-spinner" />
  if (status === 'done') return <span aria-label={t('organizeStages.status.done')} className="backup-complete organize-stage-complete">✓</span>
  if (status === 'failed') return <span className="organize-stage-failed" role="alert">{t('organizeStages.status.failed')}</span>
  return <span className="organize-stage-pending">{t('organizeStages.status.pending')}</span>
}
