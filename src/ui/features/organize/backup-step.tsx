import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isDevelopmentDiagnostics } from '../../../app/development-diagnostics'
import type { AgentId } from '../../../domain/agent'
import type { NativeBackupResult } from '../../../contracts/backup'
import type { InstructionConflictDecision, NativeInstructionOrganizeResult, NativePrepareInstructionOrganizeResult, PreparedInstructionCandidate } from '../../../contracts/instruction-organize'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { NativeOrganizeSkillsResult, NativePrepareSkillOrganizeResult, PreparedSkillCandidate, SkillConflictDecision } from '../../../contracts/skill-organize'
import type { AppError } from '../../../contracts/app-error'

type BackupStatus = 'pending' | 'running' | 'done' | 'failed'
type OrganizeStageStatus = 'pending' | 'running' | 'done' | 'failed'
type ExecutionRowStatus = OrganizeStageStatus | 'skipped'

interface ExecutionRow {
  cells: string[]
  id: string
  status: ExecutionRowStatus
}

const organizeStageKeys = ['conflictCheck', 'instruction', 'skill', 'mcp', 'plugin'] as const
type OrganizeStageKey = (typeof organizeStageKeys)[number]

export function BackupStep({
  agentIds,
  onCreateBackup,
  onBackupCreated,
  onPrepareInstructions,
  onOrganizeInstructions,
  onPrepareSkills,
  onOrganizeSkills,
  onRevealBackup,
}: {
  agentIds: readonly AgentId[]
  onCreateBackup: (skillOriginalPaths?: readonly string[], instructionOriginalPaths?: readonly string[]) => Promise<GatewayResult<NativeBackupResult>>
  onBackupCreated?: (backup: NativeBackupResult) => void
  onPrepareInstructions?: () => Promise<GatewayResult<NativePrepareInstructionOrganizeResult>>
  onOrganizeInstructions?: (backup: NativeBackupResult, prepared: NativePrepareInstructionOrganizeResult, decisions: readonly InstructionConflictDecision[]) => Promise<GatewayResult<NativeInstructionOrganizeResult>>
  onPrepareSkills?: () => Promise<GatewayResult<NativePrepareSkillOrganizeResult>>
  onOrganizeSkills?: (backup: NativeBackupResult, prepared: NativePrepareSkillOrganizeResult, decisions: readonly SkillConflictDecision[]) => Promise<GatewayResult<NativeOrganizeSkillsResult>>
  onRevealBackup: (path: string) => Promise<GatewayResult<void>>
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
  })
  const [expanded, setExpanded] = useState(true)
  const [preparedInstructions, setPreparedInstructions] = useState<NativePrepareInstructionOrganizeResult | null>(null)
  const [instructionDecisions, setInstructionDecisions] = useState<Record<string, InstructionConflictDecision>>({})
  const [preparedSkills, setPreparedSkills] = useState<NativePrepareSkillOrganizeResult | null>(null)
  const [skillDecisions, setSkillDecisions] = useState<Record<string, SkillConflictDecision>>({})
  const [instructionResult, setInstructionResult] = useState<NativeInstructionOrganizeResult | null>(null)
  const [skillResult, setSkillResult] = useState<NativeOrganizeSkillsResult | null>(null)
  const [expandedExecutionStages, setExpandedExecutionStages] = useState({ instruction: true, skill: true })
  const started = useRef(false)

  const runBackup = async (
    skillOriginalPaths?: readonly string[],
    instructionOriginalPaths?: readonly string[],
    preparedInstructionsForRun: NativePrepareInstructionOrganizeResult | null = preparedInstructions,
    preparedForRun: NativePrepareSkillOrganizeResult | null = preparedSkills,
    instructionDecisionsForRun: Record<string, InstructionConflictDecision> = instructionDecisions,
    decisionsForRun: Record<string, SkillConflictDecision> = skillDecisions,
  ) => {
    setStatus('running')
    setError(null)
    setResult(null)
    setInstructionResult(null)
    setSkillResult(null)
    setStageStatuses({ conflictCheck: 'pending', instruction: 'pending', skill: 'pending', mcp: 'pending', plugin: 'pending' })
    const nextResult = await onCreateBackup(skillOriginalPaths, instructionOriginalPaths)
    if (!nextResult.ok) {
      setError(nextResult.error)
      setStatus('failed')
      return
    }
    setResult(nextResult.value)
    setStatus('done')
    onBackupCreated?.(nextResult.value)
    setStageStatuses((current) => ({ ...current, conflictCheck: 'done' }))
    if (onOrganizeInstructions && preparedInstructionsForRun) {
      setStageStatuses((current) => ({ ...current, instruction: 'running' }))
      const organizeResult = await onOrganizeInstructions(nextResult.value, preparedInstructionsForRun, Object.values(instructionDecisionsForRun))
      if (organizeResult.ok) setInstructionResult(organizeResult.value)
      setStageStatuses((current) => ({
        ...current,
        instruction: organizeResult.ok ? 'done' : 'failed',
      }))
      if (!organizeResult.ok) return
    }
    if (onOrganizeSkills && preparedForRun) {
      setStageStatuses((current) => ({ ...current, skill: 'running' }))
      const skillResult = await onOrganizeSkills(nextResult.value, preparedForRun, Object.values(decisionsForRun))
      if (skillResult.ok) setSkillResult(skillResult.value)
      setStageStatuses((current) => ({ ...current, skill: skillResult.ok ? 'done' : 'failed' }))
    }
  }

  useEffect(() => {
    if (started.current) return
    started.current = true
    if (!onPrepareInstructions && !onPrepareSkills) {
      void runBackup()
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
      const preparedInstructionResult = instructionPreparation?.value ?? null
      const preparedSkillResult = skillPreparation?.value ?? null
      setPreparedInstructions(preparedInstructionResult)
      setPreparedSkills(preparedSkillResult)
      const instructionConflicts = preparedInstructionResult?.conflicts ?? []
      const skillConflicts = preparedSkillResult?.conflicts ?? []
      if (instructionConflicts.length === 0 && skillConflicts.length === 0) {
        setStageStatuses((current) => ({ ...current, conflictCheck: 'done' }))
        void runBackup(
          preparedSkillResult?.candidates.filter((candidate) => candidate.removeSource).map((candidate) => candidate.originalPath),
          preparedInstructionResult?.candidates.map((candidate) => candidate.originalPath),
          preparedInstructionResult,
          preparedSkillResult,
          {},
          {},
        )
        return
      }
      setInstructionDecisions(Object.fromEntries(instructionConflicts.map((conflict) => [conflict.candidate.originalPath, {
        originalPath: conflict.candidate.originalPath,
        resolution: 'skip' as const,
      }])))
      setSkillDecisions(Object.fromEntries(skillConflicts.map((conflict) => [conflict.candidate.originalPath, {
        originalPath: conflict.candidate.originalPath,
        resolution: 'skip' as const,
      }])))
    })()
  }, [])

  const continueAfterConflicts = () => {
    if (!preparedInstructions && !preparedSkills) return
    setStageStatuses((current) => ({ ...current, conflictCheck: 'done' }))
    const acceptedInstructionPaths = preparedInstructions?.candidates
      .filter((candidate) => instructionDecisions[candidate.originalPath]?.resolution !== 'skip')
      .map((candidate) => candidate.originalPath)
    const acceptedSkillPaths = preparedSkills?.candidates
      .filter((candidate) => skillDecisions[candidate.originalPath]?.resolution !== 'skip')
      .filter((candidate) => candidate.removeSource)
      .map((candidate) => candidate.originalPath)
    void runBackup(acceptedSkillPaths, acceptedInstructionPaths, preparedInstructions, preparedSkills, instructionDecisions, skillDecisions)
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

  return <div className="organize-flow" aria-busy={status === 'running' || stageStatuses.instruction === 'running'}>
    <section className={`backup-step organize-stage-row is-${status}`}>
      <header className="backup-heading organize-stage-heading">
        <div className="backup-title">
          <button
            aria-expanded={expanded}
            aria-label={expanded ? t('backup.collapse') : t('backup.expand')}
            className="organize-stage-toggle"
            onClick={() => setExpanded((current) => !current)}
            type="button"
          >
            <span aria-hidden="true">{expanded ? '−' : '+'}</span>
          </button>
          <h1>{t('backup.title')}</h1>
          <p>{t('backup.description')}</p>
        </div>
        <StageIndicator status={status} />
      </header>
      {expanded && <div className="execution-result-table is-backup" role="status">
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
              ? <button className="backup-path" onClick={() => void onRevealBackup(agentResult.backupPath)} type="button">{agentResult.backupPath}</button>
              : <span className="backup-path">—</span>}
            <span className={`execution-result-status is-${status}`}>
              {status === 'running' && <span aria-hidden="true" className="backup-spinner" />}
              {status === 'done' && <span aria-hidden="true">✓</span>}
              {t(`backup.status.${status}`)}
            </span>
          </div>
        })}
      </div>}
      {expanded && status === 'failed' && <div className="backup-retry">
        <p className="backup-error" role="alert">{t('backup.failed')}</p>
        {isDevelopmentDiagnostics && error && <pre className="backup-diagnostic">{formatDiagnostic(error)}</pre>}
        <button className="backup-confirm-button" onClick={() => void runBackup()} type="button">{t('backup.retry')}</button>
      </div>}
    </section>
    <div className="organize-stage-list">
      {organizeStageKeys.map((stage) => {
        const rows = stage === 'instruction' ? instructionRows : stage === 'skill' ? skillRows : []
        const isExecutionStage = stage === 'instruction' || stage === 'skill'
        const isExpanded = stage === 'instruction' ? expandedExecutionStages.instruction : expandedExecutionStages.skill
        return <section className={`organize-stage-row is-${stageStatuses[stage]}`} key={stage}>
        <div className="organize-stage-heading">
          {isExecutionStage && rows.length > 0
            ? <button
                aria-expanded={isExpanded}
                className="organize-stage-toggle"
                onClick={() => setExpandedExecutionStages((current) => ({ ...current, [stage]: !current[stage] }))}
                type="button"
              >
                <span aria-hidden="true">{isExpanded ? '−' : '+'}</span>
                <h2>{t(`organizeStages.${stage}`)}</h2>
              </button>
            : <h2>{t(`organizeStages.${stage}`)}</h2>}
          <StageIndicator status={stageStatuses[stage]} />
        </div>
        {isExecutionStage && rows.length > 0 && isExpanded && <ExecutionResultTable kind={stage} rows={rows} />}
        {stage === 'instruction' && stageStatuses.instruction === 'failed' && <div className="organize-stage-error" role="alert">
          <p>{t('organizeStages.failed')}</p>
          <button className="organize-stage-retry" onClick={() => void runBackup()} type="button">{t('backup.retry')}</button>
        </div>}
        {stage === 'conflictCheck' && ((preparedInstructions?.conflicts.length ?? 0) > 0 || (preparedSkills?.conflicts.length ?? 0) > 0) && status === 'pending' && <div className="skill-conflict-list">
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
          <button className="backup-confirm-button" onClick={continueAfterConflicts} type="button">{t('backup.retry')}</button>
        </div>}
      </section>
      })}
    </div>
  </div>
}

function ExecutionResultTable({ kind, rows }: { kind: 'instruction' | 'skill', rows: readonly ExecutionRow[] }) {
  const { t } = useTranslation()
  const headers = kind === 'instruction'
    ? [t('organizeStages.execution.fileName'), t('organizeStages.execution.from'), t('organizeStages.execution.moduleTransform'), t('organizeStages.execution.action')]
    : [t('organizeStages.execution.name'), t('organizeStages.execution.scope'), t('organizeStages.execution.type'), t('organizeStages.execution.from'), t('organizeStages.execution.action')]

  return <div className={`execution-result-table is-${kind}`} role="status">
    <div className="execution-result-row is-header">
      {headers.map((header) => <span key={header}>{header}</span>)}
      <span>{t('organizeStages.execution.status')}</span>
    </div>
    {rows.map((row) => <div className="execution-result-row" key={row.id}>
      {row.cells.map((cell, index) => <span key={`${row.id}-${index}`} title={cell}>{cell}</span>)}
      <ExecutionRowStatus status={row.status} />
    </div>)}
  </div>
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

function StageIndicator({ status }: { status: OrganizeStageStatus }) {
  const { t } = useTranslation()
  if (status === 'running') return <span aria-label={t('organizeStages.status.running')} className="backup-spinner" />
  if (status === 'done') return <span aria-label={t('organizeStages.status.done')} className="backup-complete organize-stage-complete">✓</span>
  if (status === 'failed') return <span className="organize-stage-failed" role="alert">{t('organizeStages.status.failed')}</span>
  return <span className="organize-stage-pending">{t('organizeStages.status.pending')}</span>
}
