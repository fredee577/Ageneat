import { createPortal } from 'react-dom'
import { CloseButton } from '../../components/close-button'
import { IconButton } from '../../components/icon-button'
import { HoverInfo } from '../../components/hover-info'
import type { ResourcePolicies } from '../../../contracts/resource-policy'
import { emptyResourcePolicies, resolveResourcePolicy } from '../../../application/resource-policy'
import { Checkbox } from '../../components/form-controls'
import { defaultNeatModeOptions, neatModeSelections } from '../../../application/neat-mode-selection'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ScanKindFailure, ScanReport, ScanResource, ScanResourceKind } from '../../../contracts/scan-result'
import type { SharedSkillScanReport } from '../../../contracts/shared-skill-source'
import { LocalFileActions } from '../../components/local-file-actions'
import { Button } from '../../components/button'
import { ActionDialog } from '../../components/action-dialog'
import { StatusToast, useStatusToast } from '../../components/status-toast'
import { LoadingDots } from '../../components/loading-dots'
import { formatFileSize } from '../../formatters/file-size'
import { estimateTokensFromBytes } from '../../../domain/token-estimate'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { AppError } from '../../../contracts/app-error'
import type { AgentId } from '../../../domain/agent'

const linkIcon = new URL('../../../../asset/link.svg', import.meta.url).href
const linkMask = { maskImage: `url(${JSON.stringify(linkIcon)})`, WebkitMaskImage: `url(${JSON.stringify(linkIcon)})` }
const shieldIcon = new URL('../../../../asset/shield-ellipsis.svg', import.meta.url).href
const shieldMask = { maskImage: `url(${JSON.stringify(shieldIcon)})`, WebkitMaskImage: `url(${JSON.stringify(shieldIcon)})` }
const agentIcons: Record<string, string> = { claude: '/asset/agentlogo/claude.svg', codex: '/asset/agentlogo/openai.svg', piAgent: '/asset/agentlogo/pi.svg', hermesAgent: '/asset/agentlogo/hermes.svg' }

const resourceKinds: ScanResourceKind[] = ['instruction', 'skill', 'mcp', 'plugin']
type ScanStatus = 'preparing' | 'scanning' | 'checking' | 'done'
type OrganizeMode = 'neat' | 'custom'
export interface OrganizeSelection { agentId: AgentId, selectedKinds: ScanResourceKind[] }
type ScanDetailTarget = { kind: ScanResourceKind } & ({ source: 'agent'; agentId: AgentId } | { source: 'shared' })

export function ScanReportView({
  reports = [],
  resourcePolicies = emptyResourcePolicies,
  organizeAgentIds = [],
  sharedSkillReport,
  sharedSkillError,
  checking = false,
  sharedSkillScanning = false,
  scanning = false,
  onRevealLocalFile,
  onRevealSharedSkillFile,
  onOrganize,
  onRefresh,
  refreshing = false,
  onSkipOrganize,
  onCompleteInitialization,
  completingInitialization = false,
}: {
  resourcePolicies?: ResourcePolicies
  reports?: { configRootMissing?: boolean; report: ScanReport; activeKind?: ScanResourceKind; failures?: readonly ScanKindFailure[]; visibleKinds?: ScanResourceKind[]; skippedKinds?: ScanResourceKind[]; error?: AppError }[]
  organizeAgentIds?: readonly AgentId[]
  sharedSkillReport?: SharedSkillScanReport
  sharedSkillError?: AppError
  checking?: boolean
  sharedSkillScanning?: boolean
  scanning?: boolean
  onRevealLocalFile: (path: string) => Promise<GatewayResult<void>>
  onRevealSharedSkillFile: (path: string) => Promise<GatewayResult<void>>
  onRefresh?: () => void
  refreshing?: boolean
  onOrganize: (selections: OrganizeSelection[], sharedSkillsSelected: boolean) => void
  onSkipOrganize?: () => void
  onCompleteInitialization?: () => void
  completingInitialization?: boolean
}) {
  const { t } = useTranslation()
  // 仅记录详情定位，避免保留 Library 核对前的快照。 / Keep identity only so Library status updates reach the open dialog.
  const [selectedDetail, setSelectedDetail] = useState<ScanDetailTarget | null>(null)
  const [organizeMode, setOrganizeMode] = useState<OrganizeMode | null>(null)
  const [neatOptions, setNeatOptions] = useState(defaultNeatModeOptions)
  const [customSelectedKinds, setCustomSelectedKinds] = useState<Partial<Record<AgentId, ScanResourceKind[]>>>({})
  const [customSharedSkillsSelected, setCustomSharedSkillsSelected] = useState(false)
  const [dismissedIssueKey, setDismissedIssueKey] = useState<string | null>(null)

  useEffect(() => {
    if (!selectedDetail) return

    const closeOnEscape = (event: KeyboardEvent) => {
        if (event.key === 'Escape') setSelectedDetail(null)
    }

    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [selectedDetail])

  useEffect(() => {
    if (!scanning) return
    setOrganizeMode(null)
    setNeatOptions(defaultNeatModeOptions)
    setCustomSelectedKinds({})
    setCustomSharedSkillsSelected(false)
    setDismissedIssueKey(null)
  }, [scanning])

  const detailsReady = !scanning && !checking && !sharedSkillScanning
  const status: ScanStatus = checking ? 'checking' : scanning ? 'scanning' : reports.length ? 'done' : 'preparing'
  const activeOrganizeMode = scanning ? null : organizeMode
  const scanIssues = !scanning ? [
    ...reports.flatMap(({ report, error, failures = [] }) => [
      ...(error ? [{ id: `${report.agentId}:scan`, source: t(`initialization.agents.${report.agentId}`), message: t(`errors.${error.code}`) }] : []),
      ...failures.map((failure) => ({ id: `${report.agentId}:${failure.kind}:${failure.phase}`, source: `${t(`initialization.agents.${report.agentId}`)} / ${t(`scanReport.kinds.${failure.kind}`)}`, message: t(`errors.${failure.error.code}`) })),
      ...(report.skippedPaths.length > 0 ? [{ id: `${report.agentId}:skipped:${report.skippedPaths.length}`, source: t(`initialization.agents.${report.agentId}`), message: t('scanReport.skipped', { count: report.skippedPaths.length }) }] : []),
    ]),
    ...(sharedSkillError ? [{ id: 'shared:scan', source: `${t('scanReport.sharedSkillSource')} / ${t('scanReport.kinds.skill')}`, message: t(`errors.${sharedSkillError.code}`) }] : []),
    ...(sharedSkillReport?.skippedPaths.length ? [{ id: `shared:skipped:${sharedSkillReport.skippedPaths.length}`, source: t('scanReport.sharedSkillSource'), message: t('scanReport.skipped', { count: sharedSkillReport.skippedPaths.length }) }] : []),
  ] : []
  const scanIssueKey = scanIssues.map((issue) => `${issue.id}:${issue.message}`).join('|')
  const scanIssuesVisible = Boolean(scanIssueKey && scanIssueKey !== dismissedIssueKey)
  const neatSelections = neatModeSelections(reports, organizeAgentIds, neatOptions)
  const hasNeatSelection = neatSelections.length > 0 || Boolean(sharedSkillReport?.resources.length)
  const hasLibraryOnlyCandidates = reports.some(row => organizeAgentIds.includes(row.report.agentId) && !row.error
    && row.report.resources.some(resource => resource.kind !== 'instruction' && !row.skippedKinds?.includes(resource.kind) && !row.failures?.some(failure => failure.kind === resource.kind)))
    || Boolean(sharedSkillReport?.resources.length)
  const hasOrganizableResources = reports.some((row) => organizeAgentIds.includes(row.report.agentId)
    && !row.error
    && row.report.resources.some((resource) => !row.skippedKinds?.includes(resource.kind) && !row.failures?.some((failure) => failure.kind === resource.kind)))
    || Boolean(sharedSkillReport?.resources.length)
  const toggleOrganizeMode = (mode: OrganizeMode) => {
    if (activeOrganizeMode === mode) {
      setOrganizeMode(null)
      if (mode === 'custom') {
        setCustomSelectedKinds({})
        setCustomSharedSkillsSelected(false)
      }
      return
    }
    setOrganizeMode(mode)
  }

  return (
    <div className="scan-report">
      <div className="scan-report-heading">
        <h1>{t('scanReport.title')}</h1>
        <p>{t('scanReport.subtitle')}</p>
        <ScanStatusIndicator status={status} />
      </div>
      <div className="scan-summary-table">
        <div className="scan-summary-header">
          <span aria-hidden="true" />
          {resourceKinds.map((kind) => <span key={kind}>{t(`scanReport.kinds.${kind}`)}</span>)}
        </div>
        {sharedSkillReport?.agentsRootAvailable && (
          <div className="scan-summary-row scan-shared-source-row">
            <div className="scan-agent-identity">
              <img alt="" src="/asset/folder-open.svg" />
              <span>{t('scanReport.sharedSkillSource')}</span>
            </div>
            {resourceKinds.map((kind) => {
              if (kind !== 'skill') return <ScanEmptyPlaceholder key={kind} />
              const resources = sharedSkillReport.resources
              const isCustomSelectable = activeOrganizeMode === 'custom' && resources.length > 0
              const isNeatSelected = activeOrganizeMode === 'neat' && resources.length > 0
              const isCustomSelected = activeOrganizeMode === 'custom' && customSharedSkillsSelected
              return (
                <div className="scan-summary-cell" key={kind}>
                  <button
                    className={`scan-summary-card${sharedSkillScanning ? ' is-scanning' : ''}${isNeatSelected ? ' is-selected' : ''}${isCustomSelected ? ' is-custom-selected' : ''}`}
                    disabled={!detailsReady || resources.length === 0}
                    onClick={() => setSelectedDetail({ kind, source: 'shared' })}
                    type="button"
                  >
                    <ScanMetric active={sharedSkillScanning} count={resources.length} rootAvailable tokenTotal={estimateTokensFromBytes(resources.reduce((total, resource) => total + resource.preloadBytes, 0))} />
                  </button>
                  {isCustomSelectable && (
                    <button
                      aria-label={t('scanReport.selectKind', { kind: `${t('scanReport.sharedSkillSource')} ${t('scanReport.kinds.skill')}` })}
                      aria-pressed={isCustomSelected}
                      className={`scan-summary-selection${isCustomSelected ? ' is-selected' : ''}`}
                      onClick={() => setCustomSharedSkillsSelected((current) => !current)}
                      type="button"
                    />
                  )}
                </div>
              )
            })}
          </div>
        )}
        {reports.map((row) => <div className="scan-summary-row" key={row.report.agentId}>
          <div className="scan-agent-identity">
            <img alt="" src={agentIcons[row.report.agentId]} />
            <span>{t(`initialization.agents.${row.report.agentId}`)}</span>
          </div>
        {row.configRootMissing ? <div className="scan-config-root-missing">{t('scanReport.configRootMissing')}</div> : resourceKinds.map((kind) => {
          if (row.skippedKinds?.includes(kind)) return <ScanEmptyPlaceholder key={kind} />
          const failure = row.failures?.find((item) => item.kind === kind)
          const isVisible = (row.visibleKinds ?? resourceKinds).includes(kind)
          const resources = failure || !isVisible ? [] : row.report?.resources.filter((resource) => resource.kind === kind) ?? []
          const tokenTotal = kind === 'instruction'
            ? estimateTokensFromBytes(resources.reduce((total, resource) => total + (resource.kind === 'instruction' ? resource.fullLoadBytes : 0), 0))
            : kind === 'skill'
              ? estimateTokensFromBytes(resources.reduce((total, resource) => total + (resource.kind === 'skill' ? resource.preloadBytes : 0), 0))
              : null
          const isOrganizeable = organizeAgentIds.includes(row.report.agentId) && !row.error && !failure
          const isCustomSelectable = isOrganizeable && activeOrganizeMode === 'custom' && resources.length > 0
          const isNeatSelected = activeOrganizeMode === 'neat' && resources.length > 0 && neatSelections.some((selection) => selection.agentId === row.report.agentId && selection.selectedKinds.includes(kind))
          const isCustomSelected = isOrganizeable && activeOrganizeMode === 'custom' && (customSelectedKinds[row.report.agentId] ?? []).includes(kind)
          // 共享扫描借用首个 Agent 上报进度，不激活其资源格。 / Shared scan reports via the first Agent without activating its cell.
          const isActiveScan = !sharedSkillScanning && row.activeKind === kind

          return (
            <div className="scan-summary-cell" key={kind}>
              <button
                className={`scan-summary-card${row.report?.rootAvailable === false ? ' is-unavailable' : ''}${failure ? ' is-failed' : ''}${isActiveScan ? ' is-scanning' : ''}${isActiveScan && !isVisible && !failure ? ' is-waiting' : ''}${isNeatSelected ? ' is-selected' : ''}${isCustomSelected ? ' is-custom-selected' : ''}`}
                disabled={!detailsReady || resources.length === 0}
                onClick={() => setSelectedDetail({ kind, source: 'agent', agentId: row.report.agentId })}
                type="button"
              >
                {failure ? <ScanFailureMetric /> : isVisible && <ScanMetric active={isActiveScan} count={resources.length} rootAvailable={row.report?.rootAvailable ?? true} tokenTotal={tokenTotal} />}
              </button>
              {isCustomSelectable && (
                <button
                  aria-label={t('scanReport.selectKind', { kind: t(`scanReport.kinds.${kind}`) })}
                  aria-pressed={isCustomSelected}
                  className={`scan-summary-selection${isCustomSelected ? ' is-selected' : ''}`}
                  onClick={() => setCustomSelectedKinds((current) => {
                    const selected = current[row.report.agentId] ?? []
                    return { ...current, [row.report.agentId]: selected.includes(kind) ? selected.filter((currentKind) => currentKind !== kind) : [...selected, kind] }
                  })}
                  type="button"
                />
              )}
            </div>
          )
      })}
        </div>)}
      </div>
      {organizeAgentIds.length > 0 && detailsReady && hasOrganizableResources && (
        <footer className="scan-report-footer">
          <div className="organize-mode-picker" role="group" aria-label={t('scanReport.chooseMode')}>
            <span>{t('scanReport.chooseMode')}</span>
            <span className="organize-mode-recommendation">
              <span>{t('scanReport.recommendation')}</span>
              <button
                aria-pressed={activeOrganizeMode === 'neat'}
                className={`organize-mode-option${activeOrganizeMode === 'neat' ? ' is-selected' : ''}`}
                onClick={() => toggleOrganizeMode('neat')}
                type="button"
              >
                {t('scanReport.neatMode')}
              </button>
              {activeOrganizeMode === 'neat' && <span className="neat-mode-options">
                <label><Checkbox checked={neatOptions.excludeSmallInstructions} onChange={(event) => setNeatOptions((current) => ({ ...current, excludeSmallInstructions: event.target.checked }))} />{t('scanReport.excludeSmallInstructions')}</label>
                <label><Checkbox checked={neatOptions.excludeInstructions} onChange={(event) => setNeatOptions((current) => ({ ...current, excludeInstructions: event.target.checked }))} />{t('scanReport.excludeInstructions')}</label>
              </span>}
            </span>
            <button
              aria-pressed={activeOrganizeMode === 'custom'}
              className={`organize-mode-option${activeOrganizeMode === 'custom' ? ' is-selected' : ''}`}
              onClick={() => toggleOrganizeMode('custom')}
              type="button"
            >
              {t('scanReport.customMode')}
            </button>
          </div>
          <div className="organize-next-step">
            <div className="scan-organize-actions">
            {onRefresh && <HoverInfo content="Rescan"><IconButton className="scan-refresh-button" iconSrc="/asset/refresh-cw.svg" label="Rescan" disabled={!detailsReady || refreshing} onClick={onRefresh} /></HoverInfo>}
            <span className={`organize-next-button-wrap${!activeOrganizeMode ? ' is-awaiting-mode' : ''}`}>
              <Button
                className="organize-next-button"
                disabled={!activeOrganizeMode || (!hasLibraryOnlyCandidates && (activeOrganizeMode === 'neat' ? !hasNeatSelection : Object.values(customSelectedKinds).every(kinds => !kinds?.length) && !customSharedSkillsSelected))}
                onClick={() => onOrganize(
                  activeOrganizeMode === 'neat' ? neatSelections : reports.flatMap((row) => !organizeAgentIds.includes(row.report.agentId) || row.error ? [] : [{
                    agentId: row.report.agentId,
                    selectedKinds: customSelectedKinds[row.report.agentId] ?? [],
                  }]).filter((selection) => selection.selectedKinds.length > 0),
                  activeOrganizeMode === 'neat' ? (sharedSkillReport?.resources.length ?? 0) > 0 : customSharedSkillsSelected,
                )}
              >
                <img alt="" className="organize-next-icon" src="/asset/shiningstar.svg" />{t('scanReport.organize')}&nbsp;&gt;
              </Button>
              {!activeOrganizeMode && <span className="organize-mode-required-tip" role="tooltip">{t('scanReport.selectOrganizeModeFirst')}</span>}
            </span>
            </div>
            <small>{t('scanReport.organizeBackup')}</small>
          </div>
        </footer>
      )}
      {organizeAgentIds.length > 0 && !scanning && !hasOrganizableResources && onSkipOrganize && (
        <footer className="scan-report-footer">
          <div />
          <div className="organize-next-step">
            <Button className="organize-next-button" onClick={onSkipOrganize}>{t('scanReport.skipOrganize')}</Button>
          </div>
        </footer>
      )}
      {!scanning && reports.length > 0 && reports.every(row => row.configRootMissing) && onCompleteInitialization && (
        <footer className="scan-report-footer">
          <div />
          <Button className="organize-next-button" disabled={completingInitialization} onClick={onCompleteInitialization}>{t('scanReport.completeInitialization')}</Button>
        </footer>
      )}
      {scanIssuesVisible && <ActionDialog title={t('scanReport.issuesTitle')} onClose={() => setDismissedIssueKey(scanIssueKey)}
        footer={<Button onClick={() => setDismissedIssueKey(scanIssueKey)}>{t('operationError.close')}</Button>}><p>{t('scanReport.issuesDescription')}</p><ul className="scan-issues-list">{scanIssues.map((issue) => <li key={issue.id}><strong>{issue.source}</strong>: {issue.message}</li>)}</ul></ActionDialog>}
      {detailsReady && selectedDetail && (
        <ScanDetailDialog
          symlinkPaths={selectedDetail.source === 'shared' ? sharedSkillReport?.symlinkPaths ?? [] : reports.find(row => row.report.agentId === selectedDetail.agentId)?.report.symlinkPaths ?? []}
          resourcePolicies={resourcePolicies}
          agentId={selectedDetail.source === 'agent' ? selectedDetail.agentId : sharedSkillReport!.sourceId}
          kind={selectedDetail.kind}
          onClose={() => setSelectedDetail(null)}
          onRevealLocalFile={selectedDetail.source === 'shared' ? onRevealSharedSkillFile : onRevealLocalFile}
          resources={selectedDetail.source === 'shared' ? sharedSkillReport?.resources ?? [] : reports.find(row => row.report.agentId === selectedDetail.agentId)?.report.resources.filter((resource) => resource.kind === selectedDetail.kind) ?? []}
          sourceLabel={selectedDetail.source === 'shared' ? t('scanReport.sharedSkillSource') : t(`initialization.agents.${selectedDetail.agentId}`)}
        />
      )}
    </div>
  )
}

function ScanStatusIndicator({ status }: { status: ScanStatus }) {
  const { t } = useTranslation()
  const isWorking = status !== 'done'
  if (!isWorking) return null

  return (
    <div className="scan-report-status" role="status">
      {t(`scanReport.${status}`)}{isWorking && <LoadingDots />}{isWorking && <span aria-label={t(`scanReport.${status}`)} className="backup-spinner" />}
    </div>
  )
}

function ScanEmptyPlaceholder() {
  return <span className="scan-summary-empty">—</span>
}

function ScanFailureMetric() {
  const { t } = useTranslation()
  return <small className="scan-summary-failed">{t('scanReport.failed')}</small>
}

function ScanMetric({ active, count, rootAvailable, tokenTotal }: { active: boolean; count: number; rootAvailable: boolean; tokenTotal: number | null }) {
  const { t } = useTranslation()
  const displayedCount = useRisingNumber(count, active)
  const displayedTokens = useRisingNumber(tokenTotal ?? 0, active)

  if (!rootAvailable || count === 0) return <ScanEmptyPlaceholder />

  return (
    <>
      <strong>{t('scanReport.count', { count: displayedCount })}</strong>
      {tokenTotal !== null && <small>{t('scanReport.estimatedTokens', { count: displayedTokens })}</small>}
    </>
  )
}

function useRisingNumber(target: number, active: boolean): number {
  const [value, setValue] = useState(active ? 0 : target)

  useEffect(() => {
    if (!active || target === 0) {
      setValue(target)
      return
    }

    setValue(0)
    const steps = Math.min(target, 8)
    let completed = 0
    const timer = window.setInterval(() => {
      completed += 1
      setValue(Math.min(target, Math.ceil(target * completed / steps)))
      if (completed >= steps) window.clearInterval(timer)
    }, 45)
    return () => window.clearInterval(timer)
  }, [active, target])

  return value
}

function ScanDetailDialog({ symlinkPaths, resourcePolicies, agentId, kind, onClose, onRevealLocalFile, resources, sourceLabel }: {
  symlinkPaths: readonly string[]
  resourcePolicies: ResourcePolicies
  agentId: AgentId
  kind: ScanResourceKind
  onClose: () => void
  onRevealLocalFile: (path: string) => Promise<GatewayResult<void>>
  resources: ScanResource[]
  sourceLabel: string
}) {
  const { t } = useTranslation()
  const { notification, showToast, dismissToast } = useStatusToast()

  const runLocalFileAction = async (action: (path: string) => Promise<GatewayResult<void>>, path: string) => {
    try {
      const result = await action(path)
      if (!result.ok) showToast(t(`errors.${result.error.code}`), 'error')
    } catch { showToast(t('errors.operationFailed'), 'error') }
  }

  const dialog = (
    <div
      className="scan-detail-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      role="presentation"
    >
      <StatusToast notification={notification} onDismiss={dismissToast} />
      <section aria-label={t('scanReport.detailTitle', { kind: t(`scanReport.kinds.${kind}`) })} className="modal-scan-detail" role="dialog">
        <CloseButton label={t('scanReport.close')} placement="dialog" onClick={onClose} />
        <header className="scan-detail-heading">
          <div className="scan-detail-heading__title">
            <p className="scan-detail-agent">{sourceLabel} · {t('scanReport.userScope')}</p>
            <h2>{t('scanReport.detailTitle', { kind: t(`scanReport.kinds.${kind}`) })}</h2>
          </div>
          {kind === 'skill' && <SkillDetailGuide />}
        </header>
        <div className="scan-detail-table" data-kind={kind}>
          <DetailHeader kind={kind} />
          {resources.map((resource) => <DetailRow symlink={symlinkPaths.includes(resource.sourcePath) || resource.sourcePath !== resource.resolvedPath || (resource.kind === 'skill' && resource.linkStatus === 'unavailable')} readOnly={resolveResourcePolicy({ agentId, kind: resource.kind, resourceId: resource.id }, resourcePolicies).access === 'readOnly'} key={resource.id} onRevealLocalFile={(path) => void runLocalFileAction(onRevealLocalFile, path)} resource={resource} />)}
        </div>
      </section>
    </div>
  )
  return typeof document === 'undefined' ? dialog : createPortal(dialog, document.body)
}

function SkillDetailGuide() {
  const { t } = useTranslation()

  return (
    <ul className="skill-detail-guide">
      <li><strong>{t('scanReport.columns.preload')}:</strong> {t('scanReport.skillDetailGuide.preload')}</li>
      <li><strong>{t('scanReport.columns.fullLoad')}:</strong> {t('scanReport.skillDetailGuide.fullLoad')}</li>
      <li><strong>{t('scanReport.columns.extraFiles')}:</strong> {t('scanReport.skillDetailGuide.skillFiles')}</li>
    </ul>
  )
}

function DetailHeader({ kind }: { kind: ScanResourceKind }) {
  const { t } = useTranslation()
  const keys = kind === 'skill'
    ? ['name', 'preload', 'fullLoad', 'extraFiles', 'path']
    : kind === 'instruction'
      ? ['name', 'type', 'fullLoad', 'path']
    : kind === 'mcp'
      ? ['name', 'description', 'transport', 'path']
      : ['name', 'description', 'components', 'userStatus', 'path']

  return <div className="scan-detail-row scan-detail-header">{keys.map((key) => <span key={key}>{t(`scanReport.columns.${key}`)}</span>)}</div>
}

function DetailRow({ onRevealLocalFile, resource, readOnly, symlink }: {
  symlink: boolean
  readOnly: boolean
  onRevealLocalFile: (path: string) => void
  resource: ScanResource
}) {
  const { t } = useTranslation()

  if (resource.kind === 'skill') {
    return (
      <div className="scan-detail-row">
        <ResourceName resource={resource} readOnly={readOnly} symlink={symlink} />
        <span>{t('scanReport.sizeTokens', { size: formatFileSize(resource.preloadBytes), tokens: estimateTokensFromBytes(resource.preloadBytes) })}</span>
        <span>{t('scanReport.sizeTokens', { size: formatFileSize(resource.fullLoadBytes), tokens: estimateTokensFromBytes(resource.fullLoadBytes) })}</span>
        <span>{t('scanReport.extraFiles', { count: resource.extraFileCount, size: formatFileSize(resource.extraFileBytes) })}</span>
        <PathValue onRevealLocalFile={onRevealLocalFile} resource={resource} />
      </div>
    )
  }

  if (resource.kind === 'instruction') {
    return (
      <div className="scan-detail-row">
        <ResourceName resource={resource} readOnly={readOnly} symlink={symlink} />
        <span>{t(`scanReport.instructionTypes.${resource.type}`)}</span>
        <span>{t('scanReport.sizeTokens', { size: formatFileSize(resource.fullLoadBytes), tokens: estimateTokensFromBytes(resource.fullLoadBytes) })}</span>
        <PathValue onRevealLocalFile={onRevealLocalFile} resource={resource} />
      </div>
    )
  }

  if (resource.kind === 'mcp') {
    return (
      <div className="scan-detail-row">
        <ResourceName resource={resource} readOnly={readOnly} symlink={symlink} />
        <ScanDescription text={resource.description ?? '—'} />
        <span>{resource.transport}</span>
        <PathValue onRevealLocalFile={onRevealLocalFile} resource={resource} />
      </div>
    )
  }

  return (
    <div className="scan-detail-row">
      <ResourceName resource={resource} readOnly={readOnly} symlink={symlink} />
      <ScanDescription text={resource.description ?? '—'} />
      <PluginComponents resource={resource} />
      <span>{resource.enabled ? t('scanReport.userStatus.enabled') : t('scanReport.userStatus.disabled')}</span>
      <PathValue onRevealLocalFile={onRevealLocalFile} resource={resource} />
    </div>
  )
}

function ScanDescription({ text }: { text: string }) {
  const { t } = useTranslation()
  const content = useRef<HTMLSpanElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  useEffect(() => setExpanded(false), [text])
  useEffect(() => {
    if (expanded) return
    const element = content.current
    if (!element) return
    const measure = () => setOverflowing(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [text, expanded])
  return <div className="scan-description">
    <span ref={content} className={`scan-description__text${expanded ? '' : ' is-collapsed'}`}>{text}</span>
    {overflowing && <button type="button" className="text-display__expand" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? t('scanReport.collapseDescription') : t('scanReport.expandDescription')}</button>}
  </div>
}

function ResourceName({ resource, readOnly, symlink }: { resource: ScanResource; readOnly: boolean; symlink: boolean }) {
  const { t } = useTranslation()
  const protectedHint = <>{t('scanReport.protectedTitle')}<br />{t('scanReport.protectedRecommendation')}</>
  return <>{resource.kind !== 'instruction' && <UnavailableSymlinkTag resource={resource} />}<NewResourceTag resource={resource} /><span className="scan-resource-name"><span>{resource.name}</span>{symlink && <HoverInfo content={t('scanReport.symlink')}><span className="scan-resource-symlink" style={linkMask} role="img" aria-label={t('scanReport.symlink')} tabIndex={0} /></HoverInfo>}{readOnly && <HoverInfo content={protectedHint}><span className="scan-resource-protected" style={shieldMask} role="img" aria-label={t('scanReport.protected')} tabIndex={0} /></HoverInfo>}</span></>
}

function UnavailableSymlinkTag({ resource }: { resource: Exclude<ScanResource, { kind: 'instruction' }> }) {
  const { t } = useTranslation()
  return resource.kind === 'skill' && resource.linkStatus === 'unavailable'
    ? <small className="scan-resource-new scan-resource-unavailable" title={t('scanReport.unavailableSymlink')}>🚫</small>
    : null
}

function NewResourceTag({ resource }: { resource: ScanResource }) {
  const { t } = useTranslation()
  const unavailable = resource.kind === 'skill' && resource.linkStatus === 'unavailable'
  return resource.kind !== 'instruction' && resource.libraryStatus === 'new' && !unavailable
    ? <small className="scan-resource-new">{t('scanReport.new')}</small>
    : null
}

function PluginComponents({ resource }: { resource: Extract<ScanResource, { kind: 'plugin' }> }) {
  const { t } = useTranslation()
  const components: Array<{ count: number; kind: string }> = [
    { count: resource.skillCount, kind: 'skill' },
    { count: resource.agentCount, kind: 'agent' },
    { count: resource.mcpCount, kind: 'MCP' },
    { count: resource.hookFileCount, kind: 'hook' },
  ].filter(({ count }) => count > 0)

  return (
    <span className="plugin-component-list">
      {components.map(({ count, kind }) => <span key={kind}>{t('scanReport.componentCount', { count, kind: t(`scanReport.componentKinds.${kind}`) })}</span>)}
    </span>
  )
}

function PathValue({ onRevealLocalFile, resource }: {
  onRevealLocalFile: (path: string) => void
  resource: ScanResource
}) {
  const isLinked = resource.sourcePath !== resource.resolvedPath
  const path = isLinked ? resource.resolvedPath : resource.sourcePath
  return <LocalFileActions displayPath={path} onReveal={() => onRevealLocalFile(resource.resolvedPath)} title={resource.resolvedPath} />
}
