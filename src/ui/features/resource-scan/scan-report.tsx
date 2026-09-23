import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ScanReport, ScanResource, ScanResourceKind } from '../../../contracts/scan-result'
import type { SharedSkillScanReport } from '../../../contracts/shared-skill-source'
import { LocalFileActions } from '../../components/local-file-actions'
import { Button } from '../../components/button'
import { ApiKeyValue } from '../../components/api-key-value'
import { LoadingDots } from '../../components/loading-dots'
import { formatFileSize } from '../../formatters/file-size'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { AppError } from '../../../contracts/app-error'

const agentIcons: Record<string, string> = { claudeCli: '/asset/agentlogo/claude.svg', codexCli: '/asset/agentlogo/openai.svg', piAgent: '/asset/agentlogo/pi.svg', hermesAgent: '/asset/agentlogo/hermes.png' }

const resourceKinds: ScanResourceKind[] = ['instruction', 'skill', 'mcp', 'plugin', 'apiKey']
type ScanStatus = 'preparing' | 'scanning' | 'done'
type OrganizeMode = 'neat' | 'custom'
type ScanDetailTarget = { kind: ScanResourceKind; source: 'agent' | 'shared'; report?: ScanReport }

export function ScanReportView({
  reports = [],
  organizeAgentId,
  sharedSkillReport,
  sharedSkillScanning = false,
  scanning = false,
  onRevealLocalFile,
  onRevealSharedSkillFile,
  onOrganize,
}: {
  reports?: { report: ScanReport; activeKind?: ScanResourceKind; visibleKinds?: ScanResourceKind[]; skippedKinds?: ScanResourceKind[]; error?: AppError }[]
  organizeAgentId?: ScanReport['agentId']
  sharedSkillReport?: SharedSkillScanReport
  sharedSkillScanning?: boolean
  scanning?: boolean
  onRevealLocalFile: (path: string) => Promise<GatewayResult<void>>
  onRevealSharedSkillFile: (path: string) => Promise<GatewayResult<void>>
  onOrganize: (selectedKinds: ScanResourceKind[], sharedSkillsSelected: boolean) => void
}) {
  const { t } = useTranslation()
  const [selectedDetail, setSelectedDetail] = useState<ScanDetailTarget | null>(null)
  const [organizeMode, setOrganizeMode] = useState<OrganizeMode | null>(null)
  const [customSelectedKinds, setCustomSelectedKinds] = useState<ScanResourceKind[]>([])
  const [customSharedSkillsSelected, setCustomSharedSkillsSelected] = useState(false)

  useEffect(() => {
    if (!selectedDetail) return

    const closeOnEscape = (event: KeyboardEvent) => {
        if (event.key === 'Escape') setSelectedDetail(null)
    }

    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [selectedDetail])

  const status: ScanStatus = scanning ? 'scanning' : reports.length ? 'done' : 'preparing'
  const toggleOrganizeMode = (mode: OrganizeMode) => {
    if (organizeMode === mode) {
      setOrganizeMode(null)
      if (mode === 'custom') {
        setCustomSelectedKinds([])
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
              const isCustomSelectable = organizeMode === 'custom' && resources.length > 0
              const isNeatSelected = organizeMode === 'neat' && resources.length > 0
              const isCustomSelected = organizeMode === 'custom' && customSharedSkillsSelected
              return (
                <div className="scan-summary-cell" key={kind}>
                  <button
                    className={`scan-summary-card${sharedSkillScanning ? ' is-scanning' : ''}${isNeatSelected ? ' is-selected' : ''}${isCustomSelected ? ' is-custom-selected' : ''}`}
                    disabled={resources.length === 0}
                    onClick={() => setSelectedDetail({ kind, source: 'shared' })}
                    type="button"
                  >
                    <ScanMetric active={sharedSkillScanning} count={resources.length} rootAvailable tokenTotal={resources.reduce((total, resource) => total + resource.preloadTokens, 0)} />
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
        {!sharedSkillScanning && reports.map((row) => <div className="scan-summary-row" key={row.report.agentId}>
          <div className="scan-agent-identity">
            <img alt="" src={agentIcons[row.report.agentId]} />
            <span>{t(`initialization.agents.${row.report.agentId}`)}</span>
          </div>
        {resourceKinds.map((kind) => {
          if (row.skippedKinds?.includes(kind)) return <ScanEmptyPlaceholder key={kind} />
          const isVisible = (row.visibleKinds ?? resourceKinds).includes(kind)
          const resources = isVisible ? row.report?.resources.filter((resource) => resource.kind === kind) ?? [] : []
          const tokenTotal = kind === 'instruction'
            ? resources.reduce((total, resource) => total + (resource.kind === 'instruction' ? resource.fullLoadTokens : 0), 0)
            : kind === 'skill'
              ? resources.reduce((total, resource) => total + (resource.kind === 'skill' ? resource.preloadTokens : 0), 0)
              : null
          const isCustomSelectable = (row.report.agentId === organizeAgentId && !row.error) && organizeMode === 'custom' && resources.length > 0
          const isNeatSelected = (row.report.agentId === organizeAgentId && !row.error) && organizeMode === 'neat' && resources.length > 0
          const isCustomSelected = (row.report.agentId === organizeAgentId && !row.error) && organizeMode === 'custom' && customSelectedKinds.includes(kind)

          return (
            <div className="scan-summary-cell" key={kind}>
              <button
                className={`scan-summary-card${row.report?.rootAvailable === false ? ' is-unavailable' : ''}${row.activeKind === kind ? ' is-scanning' : ''}${row.activeKind === kind && !isVisible ? ' is-waiting' : ''}${isNeatSelected ? ' is-selected' : ''}${isCustomSelected ? ' is-custom-selected' : ''}`}
                disabled={resources.length === 0}
                onClick={() => setSelectedDetail({ kind, source: 'agent', report: row.report })}
                type="button"
              >
                {isVisible && <ScanMetric active={row.activeKind === kind} count={resources.length} rootAvailable={row.report?.rootAvailable ?? true} tokenTotal={tokenTotal} />}
              </button>
              {isCustomSelectable && (
                <button
                  aria-label={t('scanReport.selectKind', { kind: t(`scanReport.kinds.${kind}`) })}
                  aria-pressed={isCustomSelected}
                  className={`scan-summary-selection${isCustomSelected ? ' is-selected' : ''}`}
                  onClick={() => setCustomSelectedKinds((current) => current.includes(kind)
                    ? current.filter((currentKind) => currentKind !== kind)
                    : [...current, kind])}
                  type="button"
                />
              )}
            </div>
          )
      })}
        </div>)}
      </div>
      {organizeAgentId && !scanning && (
        <footer className="scan-report-footer">
          <div className="organize-mode-picker" role="group" aria-label={t('scanReport.chooseMode')}>
            <span>{t('scanReport.chooseMode')}</span>
            <span className="organize-mode-recommendation">
              <span>{t('scanReport.recommendation')}</span>
              <button
                aria-pressed={organizeMode === 'neat'}
                className={`organize-mode-option${organizeMode === 'neat' ? ' is-selected' : ''}`}
                onClick={() => toggleOrganizeMode('neat')}
                type="button"
              >
                {t('scanReport.neatMode')}
              </button>
            </span>
            <button
              aria-pressed={organizeMode === 'custom'}
              className={`organize-mode-option${organizeMode === 'custom' ? ' is-selected' : ''}`}
              onClick={() => toggleOrganizeMode('custom')}
              type="button"
            >
              {t('scanReport.customMode')}
            </button>
          </div>
          <div className="organize-next-step">
            <span className={`organize-next-button-wrap${!organizeMode ? ' is-awaiting-mode' : ''}`}>
              <Button
                className="organize-next-button"
                disabled={!organizeMode || (organizeMode === 'custom' && customSelectedKinds.length === 0 && !customSharedSkillsSelected)}
                onClick={() => onOrganize(
                  organizeMode === 'neat' ? resourceKinds : customSelectedKinds,
                  organizeMode === 'neat' ? (sharedSkillReport?.resources.length ?? 0) > 0 : customSharedSkillsSelected,
                )}
              >
                <img alt="" className="organize-next-icon" src="/asset/shiningstar.svg" />{t('scanReport.organize')}&nbsp;&gt;
              </Button>
              {!organizeMode && <span className="organize-mode-required-tip" role="tooltip">{t('scanReport.selectOrganizeModeFirst')}</span>}
            </span>
            <small>{t('scanReport.organizeBackup')}</small>
          </div>
        </footer>
      )}
      {!scanning && reports.map(({ report, error }) => <div key={report.agentId}>
        {error && <p className="scan-warning">{t(`initialization.agents.${report.agentId}`)}: {t(`errors.${error.code}`)}</p>}
        {report.skippedPaths.length > 0 && <p className="scan-warning">{t(`initialization.agents.${report.agentId}`)}: {t('scanReport.skipped', { count: report.skippedPaths.length })}</p>}
      </div>)}
      {!scanning && Boolean(sharedSkillReport?.skippedPaths.length) && <p className="scan-warning">{t('scanReport.sharedSkillSource')}: {t('scanReport.skipped', { count: sharedSkillReport!.skippedPaths.length })}</p>}
      {selectedDetail && (
        <ScanDetailDialog
          kind={selectedDetail.kind}
          onClose={() => setSelectedDetail(null)}
          onRevealLocalFile={selectedDetail.source === 'shared' ? onRevealSharedSkillFile : onRevealLocalFile}
          resources={selectedDetail.source === 'shared' ? sharedSkillReport?.resources ?? [] : selectedDetail.report?.resources.filter((resource) => resource.kind === selectedDetail.kind) ?? []}
          sourceLabel={selectedDetail.source === 'shared' ? t('scanReport.sharedSkillSource') : t(`initialization.agents.${selectedDetail.report?.agentId}`)}
        />
      )}
    </div>
  )
}

function ScanStatusIndicator({ status }: { status: ScanStatus }) {
  const { t } = useTranslation()

  return (
    <div className="scan-report-status" role="status">
      {t(`scanReport.${status}`)}{status !== 'done' && <LoadingDots />}
    </div>
  )
}

function ScanEmptyPlaceholder() {
  return <span className="scan-summary-empty">—</span>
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

function ScanDetailDialog({ kind, onClose, onRevealLocalFile, resources, sourceLabel }: {
  kind: ScanResourceKind
  onClose: () => void
  onRevealLocalFile: (path: string) => Promise<GatewayResult<void>>
  resources: ScanResource[]
  sourceLabel: string
}) {
  const { t } = useTranslation()
  const [localFileActionError, setLocalFileActionError] = useState<AppError | null>(null)

  const runLocalFileAction = async (action: (path: string) => Promise<GatewayResult<void>>, path: string) => {
    const result = await action(path)
    setLocalFileActionError(result.ok ? null : result.error)
  }

  return (
    <div
      className="scan-detail-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      role="presentation"
    >
      <section aria-label={t('scanReport.detailTitle', { kind: t(`scanReport.kinds.${kind}`) })} className="scan-detail-dialog" role="dialog">
        <button aria-label={t('scanReport.close')} className="scan-detail-close" onClick={onClose} type="button">×</button>
        <p className="scan-detail-agent">{sourceLabel} · {t('scanReport.userScope')}</p>
        {kind === 'skill' && <SkillDetailGuide />}
        <h2>{t('scanReport.detailTitle', { kind: t(`scanReport.kinds.${kind}`) })}</h2>
        <div className="scan-detail-table" data-kind={kind}>
          <DetailHeader kind={kind} />
          {resources.map((resource) => <DetailRow key={resource.id} onRevealLocalFile={(path) => void runLocalFileAction(onRevealLocalFile, path)} resource={resource} />)}
        </div>
        {localFileActionError && <p className="local-file-action-error">{t(`errors.${localFileActionError.code}`)}</p>}
      </section>
    </div>
  )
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
      : kind === 'plugin'
        ? ['name', 'description', 'components', 'userStatus', 'path']
        : ['apiKey', 'baseUrl', 'path']

  return <div className="scan-detail-row scan-detail-header">{keys.map((key) => <span key={key}>{t(`scanReport.columns.${key}`)}</span>)}</div>
}

function DetailRow({ onRevealLocalFile, resource }: {
  onRevealLocalFile: (path: string) => void
  resource: ScanResource
}) {
  const { t } = useTranslation()

  if (resource.kind === 'skill') {
    return (
      <div className="scan-detail-row">
        <ResourceName resource={resource} />
        <span>{t('scanReport.sizeTokens', { size: formatFileSize(resource.preloadBytes), tokens: resource.preloadTokens })}</span>
        <span>{t('scanReport.sizeTokens', { size: formatFileSize(resource.fullLoadBytes), tokens: resource.fullLoadTokens })}</span>
        <span>{t('scanReport.extraFiles', { count: resource.extraFileCount, size: formatFileSize(resource.extraFileBytes) })}</span>
        <PathValue onRevealLocalFile={onRevealLocalFile} resource={resource} />
      </div>
    )
  }

  if (resource.kind === 'instruction') {
    return (
      <div className="scan-detail-row">
        <span>{resource.name}</span>
        <span>{t(`scanReport.instructionTypes.${resource.type}`)}</span>
        <span>{t('scanReport.sizeTokens', { size: formatFileSize(resource.fullLoadBytes), tokens: resource.fullLoadTokens })}</span>
        <PathValue onRevealLocalFile={onRevealLocalFile} resource={resource} />
      </div>
    )
  }

  if (resource.kind === 'mcp') {
    return (
      <div className="scan-detail-row">
        <ResourceName resource={resource} />
        <span>{resource.description ?? '—'}</span>
        <span>{resource.transport}</span>
        <PathValue onRevealLocalFile={onRevealLocalFile} resource={resource} />
      </div>
    )
  }

  if (resource.kind === 'apiKey') {
    return (
      <div className="scan-detail-row">
        <NewResourceTag resource={resource} />
        <span className="scan-resource-name"><ApiKeyValue value={resource.apiKey} /></span>
        <span>{resource.baseUrl ?? '—'}</span>
        <PathValue onRevealLocalFile={onRevealLocalFile} resource={resource} />
      </div>
    )
  }

  return (
    <div className="scan-detail-row">
      <ResourceName resource={resource} />
      <span>{resource.description ?? '—'}</span>
      <PluginComponents resource={resource} />
      <span>{resource.enabled ? t('scanReport.userStatus.enabled') : t('scanReport.userStatus.disabled')}</span>
      <PathValue onRevealLocalFile={onRevealLocalFile} resource={resource} />
    </div>
  )
}

function ResourceName({ resource }: { resource: Exclude<ScanResource, { kind: 'instruction' | 'apiKey' }> }) {
  return <><UnavailableSymlinkTag resource={resource} /><NewResourceTag resource={resource} /><span className="scan-resource-name">{resource.name}</span></>
}

function UnavailableSymlinkTag({ resource }: { resource: Exclude<ScanResource, { kind: 'instruction' | 'apiKey' }> }) {
  return resource.kind === 'skill' && resource.linkStatus === 'unavailable'
    ? <small className="scan-resource-new scan-resource-unavailable" title="Unavailable symlink">🚫</small>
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
      {components.map(({ count, kind }) => <span key={kind}>{t('scanReport.componentCount', { count, kind })}</span>)}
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
