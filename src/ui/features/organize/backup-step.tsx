import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentId } from '../../../domain/agent'
import type { NativeBackupResult } from '../../../contracts/backup'
import type { NativeInstructionOrganizeResult, PreparedInstructionCandidate } from '../../../contracts/instruction-organize'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { NativeOrganizeSkillsResult, NativePrepareSkillOrganizeResult, PreparedSkillCandidate, SkillConflictDecision } from '../../../contracts/skill-organize'
import type { NativePrepareResourceOrganizeResult, NativeResourceOrganizeResult, ResourceConflictDecision } from '../../../contracts/resource-organize'
import type { LocalFileReference } from '../../../contracts/local-file-action'
import { createOrganizeWorkflow, organizeStageKeys, type OrganizeWorkflowOptions, type OrganizeStageKey, type OrganizeStageStatus } from '../../../application/organize-workflow'
import { Button } from '../../components/button'
import { ApiKeyValue } from '../../components/api-key-value'
import { CollapsibleStage } from '../../components/collapsible-stage'
import { ConflictCheck, type ConflictCheckItem, type ConflictResolution } from '../../components/conflict-check'
import { OperationErrorModal } from '../../components/operation-error-modal'

type ExecutionRowStatus = OrganizeStageStatus | 'skipped'

interface ExecutionRow {
  apiKey?: string | null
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
    const candidate = preparedResources?.mcps.find((item) => mcpCandidateKey(item.originalPath, item.name) === conflict.candidateKey)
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
  apiKeyValues: Readonly<Record<string, string | null>>
  onRevealBackup: (path: string) => Promise<GatewayResult<void>>
  onRevealConflictPath: (reference: LocalFileReference) => Promise<GatewayResult<void>>
  onContinueToNewInstruction: () => void
}) {
  const { t } = useTranslation()
  const { agentIds, apiKeyValues, onRevealBackup, onRevealConflictPath, onContinueToNewInstruction } = props
  const [workflow] = useState(() => createOrganizeWorkflow(props))
  const { status, error, result, stageStatuses, preparedInstructions, preparedSkills, skillDecisions, instructionResult, skillResult, preparedResources, resourceDecisions, resourceResult, preparationComplete, completed } = useSyncExternalStore(workflow.subscribe, workflow.getSnapshot)
  const [expanded, setExpanded] = useState(true)
  const [expandedExecutionStages, setExpandedExecutionStages] = useState({ instruction: true, skill: true, plugin: true, mcp: true, apiKey: true })
  useEffect(() => { void workflow.start() }, [workflow])

  const instructionRows = buildInstructionExecutionRows(
    preparedInstructions?.candidates ?? [],
    instructionResult,
    stageStatuses.instruction,
  )
  const skillRows = buildSkillExecutionRows(
    preparedSkills?.candidates ?? [],
    skillDecisions,
    preparedSkills?.conflicts ?? [],
    skillResult,
    stageStatuses.skill,
  )
  const pluginRows = buildPluginExecutionRows(preparedResources?.plugins ?? [], resourceResult, stageStatuses.plugin)
  const mcpRows = buildMcpExecutionRows(preparedResources?.mcps ?? [], resourceDecisions, resourceResult, stageStatuses.mcp)
  const apiKeyRows = buildApiKeyExecutionRows(preparedResources?.apiKeys ?? [], apiKeyValues, resourceResult, stageStatuses.apiKey)
  const conflictItems = buildConflictCheckItems(preparedSkills, skillDecisions, preparedResources, resourceDecisions)
  const stageHasSecondaryContent: Record<OrganizeStageKey, boolean> = {
    conflictCheck: (preparedSkills?.conflicts.length ?? 0) > 0 || (preparedResources?.conflicts.length ?? 0) > 0,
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
    </CollapsibleStage>
    <div className="organize-stage-list">
      {organizeStageKeys.map((stage) => {
        const rows = stage === 'instruction' ? instructionRows : stage === 'skill' ? skillRows : stage === 'plugin' ? pluginRows : stage === 'mcp' ? mcpRows : stage === 'apiKey' ? apiKeyRows : []
        const isExecutionStage = stage === 'instruction' || stage === 'skill' || stage === 'plugin' || stage === 'mcp' || stage === 'apiKey'
        const isExpanded = isExecutionStage ? expandedExecutionStages[stage] : false
        const hasConflicts = stage === 'conflictCheck' && ((preparedSkills?.conflicts.length ?? 0) > 0 || (preparedResources?.conflicts.length ?? 0) > 0) && status === 'done' && stageStatuses.conflictCheck === 'pending'
        const hasContent = (isExecutionStage && rows.length > 0) || hasConflicts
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
        {hasConflicts && <ConflictCheck
          items={conflictItems}
          onConfirm={() => void workflow.continueAfterConflicts()}
          onNewNameChange={workflow.changeNewName}
          onReveal={(reference) => void onRevealConflictPath(reference)}
          onResolutionChange={workflow.changeResolution}
        />}
        </>}
      </CollapsibleStage>
      })}
    </div>
    {error && <OperationErrorModal error={error} onClose={workflow.dismissError} />}
    {completed && <div className="organize-complete-footer">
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
        : [t('organizeStages.execution.name'), t('organizeStages.execution.from'), t('organizeStages.execution.action')]
  return <div className={`execution-result-table is-${kind}`} role="status">
    <div className="execution-result-row is-header">
      {headers.map((header) => <span key={header}>{header}</span>)}
      <span>{t('organizeStages.execution.status')}</span>
    </div>
    {rows.map((row) => <div className="execution-result-row" key={row.id}>
      {row.cells.map((cell, index) => kind === 'apiKey' && index === 0
        ? <ApiKeyValue key={`${row.id}-${index}`} maskedValue={cell} value={row.apiKey ?? null} />
        : <span key={`${row.id}-${index}`} title={cell}>{cell}</span>)}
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
  result: NativeInstructionOrganizeResult | null,
  stageStatus: OrganizeStageStatus,
): ExecutionRow[] {
  const completedModules = new Map(result?.modules.map((module) => [module.originalPath, module]) ?? [])
  return candidates.map((candidate) => {
    const completedModule = completedModules.get(candidate.originalPath)
    const action = completedModule?.sourceAction ?? (candidate.sourceType === 'included' ? 'copy' : 'remove')
    const moduleFileName = completedModule?.moduleFileName ?? candidate.moduleFileName
    return {
      id: candidate.originalPath,
      cells: [fileName(candidate.originalPath), 'claude-cli', moduleFileName, action],
      status: executionStatus(stageStatus, Boolean(completedModule) || action === 'remove', false),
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
      id: candidate.originalPath,
      cells: [resolution === 'new' ? decisions[candidate.originalPath]?.newSkillName ?? candidate.skillName : candidate.skillName, 'user', candidate.expectedEntryType, skillSourceName(candidate.agentId), sourceAction],
      status: executionStatus(stageStatus, completed || sourceAction === 'remove', sourceAction === 'skip'),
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
  result: NativeResourceOrganizeResult | null,
  stageStatus: OrganizeStageStatus,
): ExecutionRow[] {
  const completed = new Set(result?.plugins.map((plugin) => plugin.name) ?? [])
  const completedActions = new Map(result?.plugins.map((plugin) => [plugin.name, plugin.action]) ?? [])
  return candidates.flatMap((candidate) => {
    const hasNoOperation = candidate.libraryAction === 'upToDate' && !candidate.userEnabled
    if (hasNoOperation) return []
    const completedAction = completedActions.get(candidate.name)
    const action = completedAction ? pluginActionLabel(completedAction) : plannedPluginAction(candidate)
    return {
      id: `plugin:${candidate.originalPath}`,
      cells: [candidate.name, 'claude-cli', action],
      status: executionStatus(stageStatus, completed.has(candidate.name), false),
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
    const removed = decisions[key]?.resolution === 'remove'
    return {
      id: key,
      cells: [decisions[key]?.resolution === 'new' ? decisions[key]?.newName ?? candidate.name : candidate.name, 'claude-cli', removed ? 'remove' : 'user scope disable'],
      status: executionStatus(stageStatus, completed.has(candidate.name), false),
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
  return candidates.filter((candidate) => candidate.libraryStatus === 'new').map((candidate) => {
    const organized = completed.get(candidate.keyName)
    return {
      apiKey: apiKeyValues[candidate.keyName] ?? null,
      id: candidate.keyName,
      cells: [organized?.maskedValue ?? candidate.maskedValue, organized?.baseUrl ?? '—'],
      status: executionStatus(stageStatus, Boolean(organized), false),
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

function StageIndicator({ isEmpty = false, status }: { isEmpty?: boolean, status: OrganizeStageStatus }) {
  const { t } = useTranslation()
  if (isEmpty && status !== 'failed') return <span aria-label="No content" className="organize-stage-empty">—</span>
  if (status === 'running') return <span aria-label={t('organizeStages.status.running')} className="backup-spinner" />
  if (status === 'done') return <span aria-label={t('organizeStages.status.done')} className="backup-complete organize-stage-complete">✓</span>
  if (status === 'failed') return <span className="organize-stage-failed" role="alert">{t('organizeStages.status.failed')}</span>
  return <span className="organize-stage-pending">{t('organizeStages.status.pending')}</span>
}

function mcpCandidateKey(originalPath: string, name: string): string { return `mcp:${originalPath}:${name}` }
