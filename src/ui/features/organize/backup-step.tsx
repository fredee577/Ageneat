import { OrganizeIntroductionDialog } from './organize-introduction-dialog'
import { formatPath } from '../../format-path'
import { HoverInfo } from '../../components/hover-info'
import { EmptyValue } from '../../components/empty-value'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { applyUserSkips, userSkipItems } from '../../../application/organize-user-skip'
import { useTranslation } from 'react-i18next'
import type { AgentId } from '../../../domain/agent'
import type { NativeBackupResult } from '../../../contracts/backup'
import type { NativeInstructionOrganizeResult, PreparedInstructionCandidate } from '../../../contracts/instruction-organize'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { NativeOrganizeSkillsResult, NativePrepareSkillOrganizeResult, PreparedSkillCandidate, SkillConflictDecision } from '../../../contracts/skill-organize'
import type { NativePrepareResourceOrganizeResult, NativeResourceOrganizeResult, ResourceConflictDecision } from '../../../contracts/resource-organize'
import type { LocalFileReference } from '../../../contracts/local-file-action'
import { createOrganizeWorkflow, organizeStageKeys, type OrganizeWorkflowOptions, type OrganizeStageKey, type OrganizeStageStatus, type ProtectedOrganizeResource } from '../../../application/organize-workflow'
import { Button } from '../../components/button'
import { ActionDialog } from '../../components/action-dialog'
import { CollapsibleStage } from '../../components/collapsible-stage'
import { ConflictCheck, type ConflictCheckItem, type ConflictResolution } from '../../components/conflict-check'
import { OrganizeIssuesModal } from './organize-issues-modal'
import { FailureCount } from '../../components/failure-count'
import { Checkbox } from '../../components/form-controls'
import { organizeItem, type OrganizeItemOutcome } from '../../../contracts/organize-report'
import type { InitialPresetSummary } from '../../../application/create-initial-presets'

type ExecutionRowStatus = OrganizeStageStatus | 'skipped' | 'protected'

export type OrganizeHeaderStatus = 'prechecking' | 'checkingPlan' | 'creatingBackup' | 'resolvingConflicts' | 'organizing' | 'finalCheck' | 'complete' | 'completeWithIssues'

interface ExecutionRow {
  sourcePath?: string
  cells: string[]
  id: string
  status: ExecutionRowStatus
}

function buildConflictCheckItems(
  preparedSkills: NativePrepareSkillOrganizeResult | null,
  skillDecisions: Readonly<Record<string, SkillConflictDecision>>,
  preparedResources: NativePrepareResourceOrganizeResult | null,
  resourceDecisions: Readonly<Record<string, ResourceConflictDecision>>,
): ConflictCheckItem[] {
  const skills = (preparedSkills?.conflicts ?? []).map((conflict) => ({
    candidate: {
      name: conflict.candidate.skillName,
      path: conflict.candidate.originalPath,
      revealReference: conflictRevealReference(skillSourceName(conflict.candidate.agentId), conflict.candidateRevealPath),
      source: skillSourceName(conflict.candidate.agentId),
    },
    id: `skill:${conflict.candidate.originalPath}`,
    kind: 'skill' as const,
    newName: skillDecisions[conflict.candidate.originalPath]?.newSkillName ?? `${conflict.candidate.skillName}-01`,
    reason: 'same skill name but different content',
    reference: {
      name: conflict.existingName,
      path: conflict.existingPath,
      revealReference: conflictRevealReference(conflict.existingSource, conflict.existingRevealPath),
      source: conflict.existingSource,
    },
    resolution: skillDecisions[conflict.candidate.originalPath]?.resolution,
  }))
  const mcps = (preparedResources?.conflicts ?? []).flatMap((conflict) => {
    if (conflict.kind !== 'mcp') return []
    const candidate = preparedResources?.mcps.find((item) => mcpCandidateKey(item.agentId, item.originalPath, item.name) === conflict.candidateKey)
    if (!candidate) return []
    return [{
      candidate: {
        name: candidate.name,
        path: candidate.originalPath,
        revealReference: conflictRevealReference(skillSourceName(candidate.agentId), conflict.candidateRevealPath),
        source: skillSourceName(candidate.agentId),
      },
      id: `resource:${conflict.candidateKey}`,
      kind: 'mcp' as const,
      newName: resourceDecisions[conflict.candidateKey]?.newName ?? `${candidate.name}-01`,
      reason: 'same MCP name but different configuration',
      reference: {
        name: conflict.existingName,
        path: conflict.existingPath,
        revealReference: conflictRevealReference(conflict.existingSource, conflict.existingRevealPath),
        source: conflict.existingSource,
      },
      resolution: resourceDecisions[conflict.candidateKey]?.resolution,
    }]
  })
  return [...skills, ...mcps]
}

function conflictRevealReference(source: string, path: string): LocalFileReference {
  // 冲突来源决定可定位边界，避免前端以任意路径请求本地访问。 / Conflict source selects the reveal boundary to prevent arbitrary local-path access from the UI.
  return {
    boundary: source === 'Ageneat library' ? 'ageneatLibrary' : source === '/.agents' ? 'sharedSkillSource' : 'userScan',
    path,
  }
}


export function BackupStep(props: OrganizeWorkflowOptions & {
  agentIds: readonly AgentId[]
  onHeaderStatusChange: (status: OrganizeHeaderStatus) => void
  onRevealBackup: (path: string) => Promise<GatewayResult<void>>
  onRevealConflictPath: (reference: LocalFileReference) => Promise<GatewayResult<void>>
  onBackToScan: () => Promise<GatewayResult<void>>
  onContinueToNewInstruction: () => void
  initialPresetSummary?: InitialPresetSummary | null
}) {
  const { t } = useTranslation()
  const { agentIds, onHeaderStatusChange, onRevealBackup, onRevealConflictPath, onBackToScan, onContinueToNewInstruction, initialPresetSummary, protectedResources = [] } = props
  const [workflow] = useState(() => createOrganizeWorkflow(props))
  const { userSkips, executing, status, error, result, stageStatuses, preparedInstructions, preparedSkills, skillDecisions, instructionResult, skillResult, preparedResources, resourceDecisions, resourceResult, preparationComplete, completed, finished, blocked, issues, outcomes, issuesVisible } = useSyncExternalStore(workflow.subscribe, workflow.getSnapshot)
  const [expanded, setExpanded] = useState(true)
  const [expandedExecutionStages, setExpandedExecutionStages] = useState({ instruction: true, skill: true, plugin: true, mcp: true })
  const [isReturningToScan, setReturningToScan] = useState(false)
  const [backError, setBackError] = useState<import('../../../contracts/app-error').AppError | null>(null)
  useEffect(() => { void workflow.prepareOrganize() }, [workflow])
  const [introductionDismissed, setIntroductionDismissed] = useState(false)
  const eligibleUserSkips = userSkipItems(preparedInstructions, preparedSkills, preparedResources)
  const selectedPlan = applyUserSkips(preparedInstructions, preparedSkills, preparedResources, userSkips)

  const instructionRows = [...buildInstructionExecutionRows(
    preparedInstructions?.candidates ?? [],
    instructionResult,
    stageStatuses.instruction,
  ), ...buildProtectedExecutionRows(protectedResources, 'instruction')]
  const skillRows = [...buildSkillExecutionRows(
    selectedPlan.skills?.candidates ?? [],
    skillDecisions,
    preparedSkills?.conflicts ?? [],
    skillResult,
    stageStatuses.skill,
  ), ...buildProtectedExecutionRows(protectedResources, 'skill')]
  const pluginRows = [...buildPluginExecutionRows(preparedResources?.plugins ?? [], resourceResult, stageStatuses.plugin), ...buildProtectedExecutionRows(protectedResources, 'plugin')]
  const mcpRows = [...buildMcpExecutionRows(preparedResources?.mcps ?? [], resourceDecisions, resourceResult, stageStatuses.mcp), ...buildProtectedExecutionRows(protectedResources, 'mcp')]
  const hiddenResourceOutcomeIds = hiddenNoOperationResourceOutcomeIds(preparedResources)
  const conflictItems = buildConflictCheckItems(preparedSkills, skillDecisions, preparedResources, resourceDecisions)
  const hasUnresolvedConflicts = conflictItems.some((item) => !item.resolution || (item.resolution === 'new' && !item.newName.trim()))
  const isOrganizeRunning = executing || organizeStageKeys.some((stage) => stageStatuses[stage] === 'running')
  const headerStatus = getOrganizeHeaderStatus({
    backupStatus: status,
    finished,
    hasIssues: issues.length > 0,
    hasUnresolvedConflicts,
    isOrganizeRunning,
    preparationComplete,
  })
  useEffect(() => { onHeaderStatusChange(headerStatus) }, [headerStatus, onHeaderStatusChange])
  const canStartOrganize = (status === 'pending' || status === 'skipped')
    && !executing
    && preparationComplete
    && !completed
    && !finished
    && !error
    && conflictItems.every((item) => item.resolution && (item.resolution !== 'new' || item.newName.trim()))
  const showNothingToOrganize = canStartOrganize && status === 'skipped' && issues.length === 0
  const stageHasSecondaryContent: Record<OrganizeStageKey, boolean> = {
    conflictCheck: (preparedSkills?.conflicts.length ?? 0) > 0 || (preparedResources?.conflicts.length ?? 0) > 0,
    instruction: instructionRows.length > 0,
    skill: skillRows.length > 0,
    plugin: pluginRows.length > 0,
    mcp: mcpRows.length > 0,
  }

  const precheckIssues = issues.filter((issue) => issue.phase === 'preflight')
  const precheckStatus: OrganizeStageStatus = preparationComplete ? 'done' : finished ? 'failed' : 'running'
  const hasBackupDetails = status === 'running' || status === 'done' || status === 'failed'
  const backToScan = async () => {
    if (isReturningToScan) return
    setReturningToScan(true)
    const discarded = await onBackToScan()
    setReturningToScan(false)
    if (!discarded.ok) setBackError(discarded.error)
  }

  return <div className="organize-flow" aria-busy={executing || precheckStatus === 'running' || status === 'running' || organizeStageKeys.some((stage) => stageStatuses[stage] === 'running')}>
    <CollapsibleStage
      className="backup-step"
      status={<StageIndicator status={precheckStatus} />}
      title={<>{t('organizeStages.precheck')}<FailureCount count={precheckIssues.length} /></>}
      titleLevel="h1"
    />
    <div className="organize-stage-list">
      {(['conflictCheck', 'backup', ...organizeStageKeys.filter((stage) => stage !== 'conflictCheck')] as const).map((stage) => {
        if (stage === 'backup') return <CollapsibleStage key="backup"
          className={`backup-step is-${status}`}
          collapseLabel={t('backup.collapse')}
          description={hasBackupDetails ? t('backup.description') : undefined}
          expandLabel={t('backup.expand')}
          expanded={hasBackupDetails ? expanded : undefined}
          onExpandedChange={hasBackupDetails ? setExpanded : undefined}
          status={<StageIndicator isEmpty={status === 'skipped'} status={status} />}
          title={t('backup.title')}
          titleLevel="h1"
        >
          {hasBackupDetails && <div className="execution-result-table is-backup" role="status">
            <div className="execution-result-row is-header">
              <span>{t('backup.columns.agent')}</span>
              <span>{t('backup.columns.path')}</span>
              <span>{t('backup.columns.status')}</span>
            </div>
            {agentIds.map((agentId) => {
              const agentResult = result?.agentBackups.find((backup) => backup.agentId === agentId)
              const displayStatus = status
              return <div className="execution-result-row" key={agentId}>
                <span>{t(`backup.agents.${agentId}`)}</span>
                {agentResult
                  ? <Button className="backup-path" onClick={() => void onRevealBackup(agentResult.backupPath)} variant="text">{formatPath(agentResult.backupPath)}</Button>
                  : <span className="backup-path"><EmptyValue /></span>}
                <span className={`execution-result-status is-${displayStatus}`}>
                  {displayStatus === 'running' && <span aria-hidden="true" className="backup-spinner" />}
                  {displayStatus === 'done' && <span aria-hidden="true" className="ui-symbol ui-symbol--check" />}
                  {t(`backup.status.${displayStatus}`)}
                </span>
              </div>
            })}
          </div>}
        </CollapsibleStage>
        const baseRows = stage === 'instruction' ? instructionRows : stage === 'skill' ? skillRows : stage === 'plugin' ? pluginRows : stage === 'mcp' ? mcpRows : []
        const rows = applyExecutionOutcomes(baseRows, outcomes.filter((item) => item.kind === stage), finished, hiddenResourceOutcomeIds)
        const failureCount = new Set(issues.filter((issue) => issue.kind === stage && issue.itemId).map((issue) => issue.itemId)).size
        const isExecutionStage = stage === 'instruction' || stage === 'skill' || stage === 'plugin' || stage === 'mcp'
        const isExpanded = isExecutionStage ? expandedExecutionStages[stage] : false
        const hasConflicts = stage === 'conflictCheck' && ((preparedSkills?.conflicts.length ?? 0) > 0 || (preparedResources?.conflicts.length ?? 0) > 0) && status === 'pending' && !executing && stageStatuses.conflictCheck === 'pending'
        const hasContent = (isExecutionStage && rows.length > 0) || hasConflicts
        return <CollapsibleStage
          className={`is-${stageStatuses[stage]}`}
          collapseLabel={t('backup.collapse')}
          expandLabel={t('backup.expand')}
          expanded={isExecutionStage && rows.length > 0 ? isExpanded : undefined}
          key={stage}
          onExpandedChange={isExecutionStage && rows.length > 0 ? (nextExpanded) => setExpandedExecutionStages((current) => ({ ...current, [stage]: nextExpanded })) : undefined}
          status={<StageIndicator isEmpty={stage !== 'conflictCheck' && preparationComplete && !stageHasSecondaryContent[stage] && !failureCount} status={stageStatuses[stage]} />}
          title={<>{t(`organizeStages.${stage}`)}<FailureCount count={failureCount} /></>}
        >
        {hasContent && <>
        {isExecutionStage && rows.length > 0 && <ExecutionResultTable kind={stage} rows={rows} userSkips={userSkips} eligibleUserSkips={eligibleUserSkips} userSkipDisabled={status !== 'pending' || isOrganizeRunning || finished || completed} onUserSkipChange={workflow.changeUserSkip} />}
        {hasConflicts && <ConflictCheck
          items={conflictItems}
          onNewNameChange={workflow.changeNewName}
          onReveal={(reference) => void onRevealConflictPath(reference)}
          onResolutionChange={workflow.changeResolution}
        />}
        </>}
      </CollapsibleStage>
      })}
    </div>
    {preparationComplete && !blocked && !finished && !completed && !executing && !issuesVisible && !showNothingToOrganize && !introductionDismissed && <OrganizeIntroductionDialog onClose={() => setIntroductionDismissed(true)} />}
    {issuesVisible && <OrganizeIssuesModal issues={issues} outcomes={outcomes} blocked={blocked} onClose={workflow.dismissError} />}
    {backError && <ActionDialog
      footer={<><Button disabled={isReturningToScan} onClick={() => void backToScan()}>{t('organizeStages.backRetry')}</Button><Button disabled={isReturningToScan} onClick={() => setBackError(null)} variant="secondary">{t('operationError.close')}</Button></>}
      onClose={() => { if (!isReturningToScan) setBackError(null) }}
      title={t('operationError.title')}
    >
      <p>{t('backup.discardFailed')}</p>
    </ActionDialog>}
    {showNothingToOrganize && <ActionDialog
      title={t('organizeStages.nothingToOrganize.title')}
      onClose={() => undefined}
      footer={<Button onClick={() => void workflow.startOrganize()}>{t('organizeStages.nothingToOrganize.confirm')}</Button>}
    >
      <p>{t('organizeStages.nothingToOrganize.message')}</p>
    </ActionDialog>}
    {canStartOrganize && !showNothingToOrganize && <div className="organize-action-footer-slot">
      <div className="organize-complete-footer organize-action-footer">
        <div className="organize-next-step">
          <Button className="organize-back-button" disabled={isReturningToScan} onClick={() => void backToScan()} variant="secondary">
            {t('organizeStages.back')}
          </Button>
          <Button className="organize-next-button" disabled={isReturningToScan} onClick={() => void workflow.startOrganize()}>
            {t('organizeStages.startOrganize')}
          </Button>
        </div>
      </div>
    </div>}
    {headerStatus === 'finalCheck' && <div className="organize-action-footer-slot">
      <div className="organize-complete-footer organize-action-footer">
        <div className="organize-next-step organize-final-check-spinner-slot">
          <span aria-label={t('initialization.headerStatuses.finalCheck')} className="backup-spinner organize-final-check-spinner" role="status" />
        </div>
      </div>
    </div>}
    {completed && initialPresetSummary && <InitialPresetResult summary={initialPresetSummary} />}
    {completed && <div className="organize-action-footer-slot">
      <div className="organize-complete-footer organize-action-footer">
        <div className="organize-next-step">
        <Button className="organize-next-button" onClick={onContinueToNewInstruction}>
          <img alt="" className="organize-next-icon" src="/asset/shiningstar.svg" />{t('organizeStages.nextInstruction')}
        </Button>
        </div>
      </div>
    </div>}
  </div>
}

function InitialPresetResult({ summary }: { summary: InitialPresetSummary }) {
  const { t } = useTranslation()
  const agentNames = (agentIds: readonly AgentId[]) => agentIds.map((agentId) => t(`backup.agents.${agentId}`)).join(', ')
  if (!summary.createdAgentIds.length && !summary.existingAgentIds.length && !summary.failed.length) return null
  return <div className="initial-preset-result" role="status">
    {summary.createdAgentIds.length > 0 && <p>{t('organizeStages.initialPreset.created', { agents: agentNames(summary.createdAgentIds) })}</p>}
    {summary.existingAgentIds.length > 0 && <p>{t('organizeStages.initialPreset.existing', { agents: agentNames(summary.existingAgentIds) })}</p>}
    {summary.failed.length > 0 && <p>{t('organizeStages.initialPreset.failed', { agents: agentNames(summary.failed.map((item) => item.agentId)) })}</p>}
  </div>
}

export function getOrganizeHeaderStatus(input: {
  backupStatus: OrganizeStageStatus
  finished: boolean
  hasIssues: boolean
  hasUnresolvedConflicts: boolean
  isOrganizeRunning: boolean
  preparationComplete: boolean
}): OrganizeHeaderStatus {
  if (input.finished) return input.hasIssues ? 'completeWithIssues' : 'complete'
  if (!input.preparationComplete) return 'prechecking'
  if (input.backupStatus === 'running') return 'creatingBackup'
  if (input.hasUnresolvedConflicts) return 'resolvingConflicts'
  if (input.isOrganizeRunning) return input.backupStatus === 'skipped' ? 'finalCheck' : 'organizing'
  return 'checkingPlan'
}

export function applyExecutionOutcomes(rows: ExecutionRow[], outcomes: readonly OrganizeItemOutcome[], finished: boolean, hiddenOutcomeIds: ReadonlySet<string> = new Set()): ExecutionRow[] {
  const byId = new Map(outcomes.map((item) => [item.itemId, item]))
  const present = new Set(rows.map((row) => row.id))
  return [
    ...rows.map((row) => {
      const outcome = byId.get(row.id) ?? (row.id.endsWith(':target') ? byId.get(row.id.slice(0, -7)) : undefined)
      return { ...row, status: outcome?.status ?? (finished && (row.status === 'pending' || row.status === 'running') ? 'skipped' : row.status) }
    }),
    ...outcomes.filter((item) => !present.has(item.itemId) && !hiddenOutcomeIds.has(item.itemId)).map((item) => ({
      id: item.itemId,
      cells: item.kind === 'instruction' ? [fileName(item.sourcePath), skillSourceName(item.agentId), '-', '-']
        : item.kind === 'skill' ? [fileName(item.sourcePath), 'user', '-', skillSourceName(item.agentId), '-']
        : [item.name ?? fileName(item.sourcePath), skillSourceName(item.agentId), '-'],
      status: item.status,
    })),
  ]
}

function hiddenNoOperationResourceOutcomeIds(prepared: NativePrepareResourceOrganizeResult | null): ReadonlySet<string> {
  return new Set([
    ...(prepared?.plugins ?? []).filter((candidate) => candidate.libraryAction === 'upToDate' && !candidate.userEnabled)
      .map((candidate) => organizeItem('plugin', candidate.agentId, candidate.originalPath, candidate.identifier).itemId),
  ])
}

function buildProtectedExecutionRows(resources: readonly ProtectedOrganizeResource[], kind: 'instruction' | 'skill' | 'plugin' | 'mcp'): ExecutionRow[] {
  return resources.flatMap(({ agentId, resource }) => {
    if (resource.kind !== kind) return []
    const id = `protected:${agentId}:${resource.id}`
    if (kind === 'instruction') return [{ id, cells: [fileName(resource.sourcePath), skillSourceName(agentId), '-', '-'], status: 'protected' }]
    if (kind === 'skill') return [{ id, cells: [resource.name, 'user', '-', skillSourceName(agentId), '-'], status: 'protected' }]
    return [{ id, cells: [resource.name, skillSourceName(agentId), '-'], status: 'protected' }]
  })
}

function ExecutionResultTable({ kind, rows, userSkips, eligibleUserSkips, userSkipDisabled, onUserSkipChange }: { kind: 'instruction' | 'skill' | 'plugin' | 'mcp', rows: readonly ExecutionRow[], userSkips: Readonly<Record<string, boolean>>, eligibleUserSkips: ReadonlySet<string>, userSkipDisabled: boolean, onUserSkipChange: (id: string, checked: boolean) => void }) {
  const { t } = useTranslation()
  const headers = kind === 'instruction'
    ? [t('organizeStages.execution.fileName'), t('organizeStages.execution.from'), t('organizeStages.execution.moduleTransform'), t('organizeStages.execution.action')]
    : kind === 'skill'
      ? [t('organizeStages.execution.name'), t('organizeStages.execution.scope'), t('organizeStages.execution.type'), t('organizeStages.execution.from'), t('organizeStages.execution.action')]
        : [t('organizeStages.execution.name'), t('organizeStages.execution.from'), t('organizeStages.execution.action')]
  return <div className={`execution-result-table is-${kind}`} role="status">
    <div className="execution-result-row is-header">
      {headers.map((header) => <span key={header}>{header}</span>)}
      <span>{t('organizeStages.execution.status')}</span>
      <span className="execution-result-user-skip">{t('organizeStages.execution.userSkip')}</span>
    </div>
    {rows.map((row) => <div className="execution-result-row" key={row.id}>
      {row.cells.map((cell, index) => {
        const displayCell = userSkips[row.id] && index === row.cells.length - 1 && kind !== 'skill' ? 'userSkip' : userSkips[row.id] && kind === 'instruction' && index === 2 ? '-' : cell
        // 只翻译枚举列，保留资源名称与文件路径。 / Translate enum columns only, preserving names and paths.
        const isEnumCell = index === row.cells.length - 1 || (kind === 'skill' && (index === 1 || index === 2 || (index === 3 && ['external', 'ageneatLibrary'].includes(displayCell))))
        const label = isEnumCell && displayCell !== '-' ? t(`organizeStages.execution.values.${displayCell}`, { defaultValue: displayCell }) : displayCell
        return <span key={`${row.id}-${index}`} title={kind === 'skill' && index === 3 && row.sourcePath ? row.sourcePath : label}>{displayCell === '-' ? <EmptyValue /> : label}</span>
      })}
      <ExecutionRowStatus status={row.status} />
      <span className="execution-result-user-skip">{eligibleUserSkips.has(row.id) && <Checkbox aria-label={`${t('organizeStages.execution.userSkip')} ${row.cells[0]}`} title={t('organizeStages.execution.userSkipHint')} checked={userSkips[row.id] === true} disabled={userSkipDisabled} onChange={(event) => onUserSkipChange(row.id, event.target.checked)} />}</span>
    </div>)}
  </div>
}

function ExecutionRowStatus({ status }: { status: ExecutionRowStatus }) {
  const { t } = useTranslation()
  if (status === 'done') return <span className="execution-result-status is-done"><span aria-hidden="true" className="ui-symbol ui-symbol--check" />{t('organizeStages.status.done')}</span>
  if (status === 'skipped') return <span className="execution-result-status is-skipped">{t('organizeStages.execution.skipped')}</span>
  if (status === 'failed') return <span className="execution-result-status is-failed">{t('organizeStages.status.failed')}</span>
  if (status === 'protected') return <span className="execution-result-status is-protected"><HoverInfo content={t('organizeStages.execution.readOnlyHint')} fitViewport><span tabIndex={0}>{t('organizeStages.status.protected')}</span></HoverInfo></span>
  return <span className="execution-result-status">{t(`organizeStages.status.${status}`)}</span>
}

function buildInstructionExecutionRows(
  candidates: readonly PreparedInstructionCandidate[],
  result: NativeInstructionOrganizeResult | null,
  stageStatus: OrganizeStageStatus,
): ExecutionRow[] {
  const completedModules = new Map(result?.modules.map((module) => [`${module.agentId ?? ''}:${module.originalPath}`, module]) ?? [])
  return candidates.map((candidate) => {
    const completedModule = completedModules.get(`${candidate.agentId ?? ''}:${candidate.originalPath}`)
    const action = completedModule?.sourceAction ?? (candidate.sourceType === 'included' ? 'copy' : 'remove')
    const moduleFileName = completedModule?.moduleFileName ?? candidate.moduleFileName
    return {
      id: candidate.agentId ? organizeItem('instruction', candidate.agentId, candidate.originalPath).itemId : candidate.originalPath,
      cells: [fileName(candidate.originalPath), candidate.agentId ? skillSourceName(candidate.agentId) : '-', moduleFileName, action],
      status: executionStatus(stageStatus, Boolean(completedModule), false),
    }
  })
}

export function buildSkillExecutionRows(
  candidates: readonly PreparedSkillCandidate[],
  decisions: Readonly<Record<string, SkillConflictDecision>>,
  conflicts: readonly NativePrepareSkillOrganizeResult['conflicts'][number][],
  result: NativeOrganizeSkillsResult | null,
  stageStatus: OrganizeStageStatus,
): ExecutionRow[] {
  const completedSkills = new Set(result?.skills.map((skill) => `${skill.agentId}:${skill.originalPath}`) ?? [])
  const entityRows: ExecutionRow[] = []
  const symlinkRows: ExecutionRow[] = []
  const targetRows: ExecutionRow[] = []
  const relinkedSymlinkPaths = new Set(candidates.flatMap((link) => {
    if (
      link.expectedEntryType !== 'symlink'
      || link.removeSource
      || link.entityScope !== 'scannedTarget'
    ) return []
    return candidates.some((source) => (
      source.expectedEntryType === 'directory'
      && source.sourceMode === 'move'
      && source.removeSource
      && source.resolvedEntityPath === link.resolvedEntityPath
    )) ? [link.originalPath] : []
  }))
  const replacedPeerKeys = new Set(conflicts.flatMap((conflict) => {
    if (decisions[conflict.candidate.originalPath]?.resolution !== 'replace' || conflict.existingSource === 'Ageneat library') return []
    return [`${conflict.existingSource}:${conflict.existingPath}`]
  }))

  for (const candidate of candidates) {
    const resolution = (decisions[candidate.originalPath] as SkillConflictDecision | undefined)?.resolution
    const key = `${candidate.agentId}:${candidate.originalPath}`
    const completed = completedSkills.has(key)
    const sourceAction = replacedPeerKeys.has(`${skillSourceName(candidate.agentId)}:${candidate.originalPath}`)
      ? 'remove'
      : resolution ?? (candidate.expectedEntryType === 'symlink'
        ? candidate.removeSource ? 'remove' : relinkedSymlinkPaths.has(candidate.originalPath) ? 'relink' : 'skip'
        : candidate.sourceMode)
    const sourceRow: ExecutionRow = {
      id: organizeItem('skill', candidate.agentId, candidate.originalPath).itemId,
      cells: [resolution === 'new' ? decisions[candidate.originalPath]?.newSkillName ?? candidate.skillName : candidate.skillName, 'user', candidate.expectedEntryType, skillSourceName(candidate.agentId), sourceAction],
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
        id: `${organizeItem('skill', candidate.agentId, candidate.originalPath).itemId}:target`,
        // Native 已解析真实路径；仅改变来源展示，不参与整理决策。 / Native resolves the path; this label never affects organization.
        cells: [candidate.skillName, 'user', 'symlinkTarget', candidate.resolvedEntityPath.startsWith('.ageneat/library/') ? 'ageneatLibrary' : 'external', 'copy'],
        sourcePath: `~/${candidate.resolvedEntityPath}`,
        status: executionStatus(stageStatus, completed, false),
      })
    }
  }

  return [...entityRows, ...symlinkRows, ...targetRows]
}

function buildPluginExecutionRows(
  candidates: readonly NativePrepareResourceOrganizeResult['plugins'][number][],
  result: NativeResourceOrganizeResult | null,
  stageStatus: OrganizeStageStatus,
): ExecutionRow[] {
  const completed = new Set(result?.plugins.map((plugin) => `${plugin.agentId}:${plugin.name}`) ?? [])
  const completedActions = new Map(result?.plugins.map((plugin) => [`${plugin.agentId}:${plugin.name}`, plugin.action]) ?? [])
  return candidates.flatMap((candidate) => {
    const hasNoOperation = candidate.libraryAction === 'upToDate' && !candidate.userEnabled
    if (hasNoOperation) return []
    const completedAction = completedActions.get(`${candidate.agentId}:${candidate.name}`)
    const action = completedAction ? pluginActionLabel(completedAction) : plannedPluginAction(candidate)
    return {
      id: organizeItem('plugin', candidate.agentId, candidate.originalPath, candidate.identifier).itemId,
      cells: [candidate.name, skillSourceName(candidate.agentId), action],
      status: executionStatus(stageStatus, completed.has(`${candidate.agentId}:${candidate.name}`), false),
    }
  })
}

function buildMcpExecutionRows(
  candidates: readonly NativePrepareResourceOrganizeResult['mcps'][number][],
  decisions: Readonly<Record<string, ResourceConflictDecision>>,
  result: NativeResourceOrganizeResult | null,
  stageStatus: OrganizeStageStatus,
): ExecutionRow[] {
  const completed = new Set(result?.mcps.map((mcp) => `${mcp.agentId}:${mcp.name}`) ?? [])
  return candidates.map((candidate) => {
    const key = mcpCandidateKey(candidate.agentId, candidate.originalPath, candidate.name)
    const removed = decisions[key]?.resolution === 'remove'
    return {
      id: organizeItem('mcp', candidate.agentId, candidate.originalPath, candidate.name).itemId,
      cells: [decisions[key]?.resolution === 'new' ? decisions[key]?.newName ?? candidate.name : candidate.name, skillSourceName(candidate.agentId), removed ? 'remove' : 'user scope disable'],
      status: executionStatus(stageStatus, completed.has(`${candidate.agentId}:${candidate.name}`), false),
    }
  })
}

function plannedPluginAction(candidate: NativePrepareResourceOrganizeResult['plugins'][number]): string {
  if (candidate.libraryAction === 'update' && candidate.userEnabled) return 'update + user scope disable'
  if (candidate.libraryAction === 'update') return 'update'
  return 'user scope disable'
}

function pluginActionLabel(action: NonNullable<NativeResourceOrganizeResult['plugins'][number]['action']>): string {
  if (action === 'updateAndDisable') return 'update + user scope disable'
  if (action === 'userScopeDisable') return 'user scope disable'
  return action
}

function executionStatus(stageStatus: OrganizeStageStatus, completed: boolean, skipped: boolean): ExecutionRowStatus {
  if (skipped) return 'skipped'
  if (stageStatus === 'running') return 'running'
  if (completed) return 'done'
  if (stageStatus === 'skipped' || stageStatus === 'failed') return 'skipped'
  if (stageStatus === 'done' && completed) return 'done'
  return 'pending'
}

function fileName(path: string): string {
  return path.split('/').filter(Boolean).at(-1) ?? path
}

function skillSourceName(agentId: AgentId): string {
  if (agentId === 'agentsSharedSkills') return '/.agents'
  if (agentId === 'claude') return 'claude'
  if (agentId === 'codex') return 'codex'
  if (agentId === 'piAgent') return 'pi'
  return 'hermes'
}

function StageIndicator({ isEmpty = false, status }: { isEmpty?: boolean, status: OrganizeStageStatus }) {
  const { t } = useTranslation()
  if (isEmpty && status !== 'failed') return <span aria-label={t('organizeStages.execution.noContent')} className="organize-stage-empty"><EmptyValue /></span>
  if (status === 'running') return <span aria-label={t('organizeStages.status.running')} className="backup-spinner" />
  if (status === 'done') return <span aria-label={t('organizeStages.status.done')} className="backup-complete organize-stage-complete"><span aria-hidden="true" className="ui-symbol ui-symbol--check" /></span>
  if (status === 'skipped') return <span className="organize-stage-pending">{t('organizeStages.execution.skipped')}</span>
  if (status === 'failed') return <span className="organize-stage-failed" role="alert">{t('organizeStages.status.failed')}</span>
  return <span className="organize-stage-pending">{t('organizeStages.status.pending')}</span>
}

function mcpCandidateKey(agentId: string, originalPath: string, name: string): string { return `mcp:${agentId}:${originalPath}:${name}` }
