import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ScanReport, ScanResource, ScanResourceKind } from '../../../contracts/scan-result'
import type { SharedSkillScanReport } from '../../../contracts/shared-skill-source'
import { LocalFileActions } from '../../components/local-file-actions'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { AppError } from '../../../contracts/app-error'

const resourceKinds: ScanResourceKind[] = ['instruction', 'skill', 'mcp', 'plugin', 'apiKey']
type ScanStatus = 'preparing' | 'scanning' | 'done'
type OrganizeMode = 'neat' | 'custom'
type ScanDetailTarget = { kind: ScanResourceKind; source: 'agent' | 'shared' }

export function ScanReportView({
  activeKind,
  report,
  sharedSkillReport,
  sharedSkillScanning = false,
  sharedSourceResolved = false,
  scanning = false,
  visibleKinds = resourceKinds,
  onRevealLocalFile,
  onRevealSharedSkillFile,
  onOrganize,
}: {
  activeKind?: ScanResourceKind
  report?: ScanReport
  sharedSkillReport?: SharedSkillScanReport
  sharedSkillScanning?: boolean
  sharedSourceResolved?: boolean
  scanning?: boolean
  visibleKinds?: ScanResourceKind[]
  onRevealLocalFile: (path: string) => Promise<GatewayResult<void>>
  onRevealSharedSkillFile: (path: string) => Promise<GatewayResult<void>>
  onOrganize: (selectedKinds: ScanResourceKind[], sharedSkillsSelected: boolean) => void
}) {
  const { t } = useTranslation()
  const [selectedDetail, setSelectedDetail] = useState<ScanDetailTarget | null>(null)
  const [organizeMode, setOrganizeMode] = useState<OrganizeMode | null>(null)
  const [customSelectedKinds, setCustomSelectedKinds] = useState<ScanResourceKind[]>([])
  const [customSharedSkillsSelected, setCustomSharedSkillsSelected] = useState(false)
  const resourcesByKind = useMemo(() => new Map(resourceKinds.map((kind) => [
    kind,
    report?.resources.filter((resource) => resource.kind === kind) ?? [],
  ])), [report])
  const claudeRootAvailable = report?.claudeRootAvailable ?? true

  useEffect(() => {
    if (!selectedDetail) return

    const closeOnEscape = (event: KeyboardEvent) => {
        if (event.key === 'Escape') setSelectedDetail(null)
    }

    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [selectedDetail])

  const highlightedKind = activeKind
  const showAgentRow = sharedSourceResolved && (!sharedSkillReport?.agentsRootAvailable || !sharedSkillScanning)
  const status: ScanStatus = scanning ? 'scanning' : report ? 'done' : 'preparing'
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
              <img alt="" src="/asset/icon/folder-open.svg" />
              <span>{t('scanReport.sharedSkillSource')}</span>
            </div>
            {resourceKinds.map((kind) => {
              if (kind !== 'skill') return <div className="scan-summary-empty" key={kind}>—</div>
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
        {showAgentRow && <div className="scan-summary-row">
          <div className="scan-agent-identity">
            <img alt="" src="/asset/icon/claude.svg" />
            <span>{t('scanReport.agentName')}</span>
          </div>
        {resourceKinds.map((kind) => {
          const isVisible = visibleKinds.includes(kind)
          const resources = isVisible ? resourcesByKind.get(kind) ?? [] : []
          const tokenTotal = kind === 'instruction'
            ? resources.reduce((total, resource) => total + (resource.kind === 'instruction' ? resource.fullLoadTokens : 0), 0)
            : kind === 'skill'
              ? resources.reduce((total, resource) => total + (resource.kind === 'skill' ? resource.preloadTokens : 0), 0)
              : null
          const isCustomSelectable = organizeMode === 'custom' && resources.length > 0
          const isNeatSelected = organizeMode === 'neat' && resources.length > 0
          const isCustomSelected = organizeMode === 'custom' && customSelectedKinds.includes(kind)

          return (
            <div className="scan-summary-cell" key={kind}>
              <button
                className={`scan-summary-card${!claudeRootAvailable ? ' is-unavailable' : ''}${highlightedKind === kind ? ' is-scanning' : ''}${highlightedKind === kind && !isVisible ? ' is-waiting' : ''}${isNeatSelected ? ' is-selected' : ''}${isCustomSelected ? ' is-custom-selected' : ''}`}
                disabled={resources.length === 0}
                onClick={() => setSelectedDetail({ kind, source: 'agent' })}
                type="button"
              >
                {isVisible && <ScanMetric active={highlightedKind === kind} count={resources.length} rootAvailable={claudeRootAvailable} tokenTotal={tokenTotal} />}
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
        </div>}
      </div>
      {report && report.skippedPaths.length > 0 && <p className="scan-warning">{t('scanReport.skipped', { count: report.skippedPaths.length })}</p>}
      {report && (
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
              <button
                className="organize-next-button"
                disabled={!organizeMode || (organizeMode === 'custom' && customSelectedKinds.length === 0 && !customSharedSkillsSelected)}
                onClick={() => onOrganize(
                  organizeMode === 'neat' ? resourceKinds : customSelectedKinds,
                  organizeMode === 'neat' ? (sharedSkillReport?.resources.length ?? 0) > 0 : customSharedSkillsSelected,
                )}
                type="button"
              >
                <span aria-hidden="true">✦</span>{t('scanReport.organize')}&nbsp;&gt;
              </button>
              {!organizeMode && <span className="organize-mode-required-tip" role="tooltip">{t('scanReport.selectOrganizeModeFirst')}</span>}
            </span>
            <small>{t('scanReport.organizeBackup')}</small>
          </div>
        </footer>
      )}
      {selectedDetail && (
        <ScanDetailDialog
          kind={selectedDetail.kind}
          onClose={() => setSelectedDetail(null)}
          onRevealLocalFile={selectedDetail.source === 'shared' ? onRevealSharedSkillFile : onRevealLocalFile}
          resources={selectedDetail.source === 'shared' ? sharedSkillReport?.resources ?? [] : resourcesByKind.get(selectedDetail.kind) ?? []}
          sourceLabel={selectedDetail.source === 'shared' ? t('scanReport.sharedSkillSource') : t('scanReport.agentName')}
        />
      )}
    </div>
  )
}

function ScanStatusIndicator({ status }: { status: ScanStatus }) {
  const { t } = useTranslation()
  const [dotCount, setDotCount] = useState(0)

  useEffect(() => {
    if (status === 'done') {
      setDotCount(0)
      return
    }

    setDotCount(1)
    const timer = window.setInterval(() => setDotCount((current) => current % 3 + 1), 320)
    return () => window.clearInterval(timer)
  }, [status])

  return (
    <div className="scan-report-status" role="status">
      {t(`scanReport.${status}`)}{'.'.repeat(dotCount)}
    </div>
  )
}

function ScanMetric({ active, count, rootAvailable, tokenTotal }: { active: boolean; count: number; rootAvailable: boolean; tokenTotal: number | null }) {
  const { t } = useTranslation()
  const displayedCount = useRisingNumber(count, active)
  const displayedTokens = useRisingNumber(tokenTotal ?? 0, active)

  if (!rootAvailable) return <strong>−</strong>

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
        ? ['name', 'description', 'components', 'path']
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
        <span>{resource.name}</span>
        <span>{t('scanReport.sizeTokens', { size: formatSize(resource.preloadBytes), tokens: resource.preloadTokens })}</span>
        <span>{t('scanReport.sizeTokens', { size: formatSize(resource.fullLoadBytes), tokens: resource.fullLoadTokens })}</span>
        <span>{t('scanReport.extraFiles', { count: resource.extraFileCount, size: formatSize(resource.extraFileBytes) })}</span>
        <PathValue onRevealLocalFile={onRevealLocalFile} resource={resource} />
      </div>
    )
  }

  if (resource.kind === 'instruction') {
    return (
      <div className="scan-detail-row">
        <span>{resource.name}</span>
        <span>{t(`scanReport.instructionTypes.${resource.type}`)}</span>
        <span>{t('scanReport.sizeTokens', { size: formatSize(resource.fullLoadBytes), tokens: resource.fullLoadTokens })}</span>
        <PathValue onRevealLocalFile={onRevealLocalFile} resource={resource} />
      </div>
    )
  }

  if (resource.kind === 'mcp') {
    return (
      <div className="scan-detail-row">
        <span>{resource.name}</span>
        <span>{resource.description ?? '—'}</span>
        <span>{resource.transport}</span>
        <PathValue onRevealLocalFile={onRevealLocalFile} resource={resource} />
      </div>
    )
  }

  if (resource.kind === 'apiKey') {
    return (
      <div className="scan-detail-row">
        <ApiKeyValue apiKey={resource.apiKey} />
        <span>{resource.baseUrl ?? '—'}</span>
        <PathValue onRevealLocalFile={onRevealLocalFile} resource={resource} />
      </div>
    )
  }

  return (
    <div className="scan-detail-row">
      <span>{resource.name}</span>
      <span>{resource.description ?? '—'}</span>
      <PluginComponents resource={resource} />
      <PathValue onRevealLocalFile={onRevealLocalFile} resource={resource} />
    </div>
  )
}

function ApiKeyValue({ apiKey }: { apiKey: string | null }) {
  const { t } = useTranslation()
  const [revealed, setRevealed] = useState(false)

  return (
    <span className="api-key-value">
      {apiKey && (
        <button
          aria-label={t(revealed ? 'scanReport.hideApiKey' : 'scanReport.revealApiKey')}
          className="api-key-toggle"
          onClick={() => setRevealed((current) => !current)}
          title={t(revealed ? 'scanReport.hideApiKey' : 'scanReport.revealApiKey')}
          type="button"
        >
          <ApiKeyVisibilityIcon hidden={revealed} />
        </button>
      )}
      <span className="api-key-text">{revealed ? apiKey ?? '—' : maskApiKey(apiKey)}</span>
    </span>
  )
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

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function maskApiKey(apiKey: string | null): string {
  if (!apiKey) return '—'
  if (apiKey.length <= 4) return '•'.repeat(apiKey.length)

  const visibleLength = Math.min(4, Math.floor((apiKey.length - 1) / 2))
  const hiddenLength = apiKey.length - visibleLength * 2
  return `${apiKey.slice(0, visibleLength)}${'•'.repeat(hiddenLength)}${apiKey.slice(-visibleLength)}`
}
