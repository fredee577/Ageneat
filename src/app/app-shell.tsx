import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LogicalSize } from '@tauri-apps/api/dpi'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { findInstalledAgents, type DiscoveredAgent } from '../application/find-installed-agents'
import { revealLocalFile } from '../application/local-file-actions'
import { scanUserResourceStage } from '../application/resource-scan'
import { scanSharedSkills } from '../application/shared-skill-scan'
import { createOrganizeBackup } from '../application/create-user-backup'
import { organizeInstructions, prepareInstructions } from '../application/organize-instructions'
import { organizePreparedSkills, prepareSkillCandidates } from '../application/organize-skills'
import { organizeResources, prepareResources } from '../application/organize-resources'
import { restoreBackup } from '../application/restore-backup'
import { prepareNewInstruction } from '../application/new-instruction-prepare'
import type { AppError } from '../contracts/app-error'
import type { ScanReport } from '../contracts/scan-result'
import type { ScanResourceKind } from '../contracts/scan-result'
import type { SharedSkillScanReport } from '../contracts/shared-skill-source'
import { createAdapterRegistry } from './adapter-registry'
import { createResourceSourceRegistry } from './resource-source-registry'
import { TauriNativeGateway } from './tauri-client'
import { agentDefinitions } from '../domain/agent'
import { ScanReportView } from '../ui/features/resource-scan/scan-report'
import { BackupStep } from '../ui/features/organize/backup-step'
import { NewInstructionStep } from '../ui/features/new-instruction/new-instruction-step'

type DiscoveryState =
  | { kind: 'finding' }
  | { kind: 'ready'; agents: DiscoveredAgent[] }
  | { kind: 'error'; error: AppError }

type ScanState =
  | { kind: 'idle' }
  | { kind: 'preparing' }
  | { kind: 'scanning'; activeKind: ScanResourceKind; activeSharedSkillSource?: boolean; report?: ScanReport; sharedSkillReport?: SharedSkillScanReport; visibleKinds: ScanResourceKind[] }
  | { kind: 'revealing'; activeKind: ScanResourceKind; report: ScanReport; sharedSkillReport?: SharedSkillScanReport; visibleKinds: ScanResourceKind[] }
  | { kind: 'ready'; report: ScanReport; sharedSkillReport?: SharedSkillScanReport }

const defaultWindowSize = { height: 800, width: 1080 }

function isTauriWindow(): boolean {
  return '__TAURI_INTERNALS__' in window
}

const agentTranslationKeys = {
  claudeCli: { name: 'initialization.agents.claudeCli', icon: '/asset/icon/claude.svg' },
  codexCli: { name: 'initialization.agents.codexCli', icon: '/asset/icon/openai.svg' },
  piAgent: { name: 'initialization.agents.piAgent', icon: '/asset/icon/pi.svg' },
  hermesAgent: { name: 'initialization.agents.hermesAgent', icon: '/asset/icon/hermes.png' },
} as const

const supportedAgents = agentDefinitions.filter((agent) => agent.supportStatus === 'supported')

export function AppShell() {
  const { t } = useTranslation()
  const [discoveryState, setDiscoveryState] = useState<DiscoveryState>({ kind: 'finding' })
  const [scanState, setScanState] = useState<ScanState>({ kind: 'idle' })
  const [scanError, setScanError] = useState<AppError | null>(null)
  const [isScopeTipsVisible, setScopeTipsVisible] = useState(true)
  const [isOrganizing, setOrganizing] = useState(false)
  const [newInstructionState, setNewInstructionState] = useState<'inactive' | 'active' | 'done'>('inactive')
  const [organizeSelection, setOrganizeSelection] = useState<ScanResourceKind[]>([])
  // 共享 Skill 独立选择，避免 Custom mode 将未选共享资源误判为迁移。 / Select shared Skills independently so Custom mode does not move unselected shared resources.
  const [sharedSkillsSelected, setSharedSkillsSelected] = useState(false)
  const [lastBackupId, setLastBackupId] = useState<string | null>(null)
  const [restoreError, setRestoreError] = useState<AppError | null>(null)
  const [isRestoring, setRestoring] = useState(false)
  const scanRunId = useRef(0)
  const windowSize = useWindowSize()
  const nativeGateway = useMemo(() => new TauriNativeGateway(), [])
  const adapterRegistry = useMemo(() => createAdapterRegistry(), [])
  const resourceSourceRegistry = useMemo(() => createResourceSourceRegistry(), [])

  useEffect(() => {
    let active = true

    void findInstalledAgents(nativeGateway, adapterRegistry).then((result) => {
      if (!active) return
      setDiscoveryState(result.ok ? { kind: 'ready', agents: result.value } : { kind: 'error', error: result.error })
    })

    return () => {
      active = false
    }
  }, [adapterRegistry, nativeGateway])

  const installedAgents = discoveryState.kind === 'ready'
    ? discoveryState.agents.filter((agent) => agent.installed)
    : []
  const isFinding = discoveryState.kind === 'finding'
  const canStartScan = discoveryState.kind === 'ready' && discoveryState.agents.some((agent) => agent.agentId === 'claudeCli' && agent.installed)
  const scanReportState = scanState.kind === 'idle' ? null : scanState
  const claudeSkillSourceMode = organizeSelection.includes('skill') ? 'move' as const : 'copy' as const
  const sharedSkillSourceMode = sharedSkillsSelected ? 'move' as const : 'copy' as const
  const organizeSkillCandidates = scanState.kind === 'ready'
    ? [
        ...(adapterRegistry.get(scanState.report.agentId)?.createSkillOrganizeCandidates(scanState.report, claudeSkillSourceMode).candidates ?? []),
        ...(scanState.sharedSkillReport?.agentsRootAvailable
          ? resourceSourceRegistry.get(scanState.sharedSkillReport.sourceId)?.createSkillOrganizeCandidates(scanState.sharedSkillReport, sharedSkillSourceMode).candidates ?? []
          : []),
      ]
    : []
  const backupAgentIds = scanState.kind === 'ready'
    ? [scanState.report.agentId, ...(scanState.sharedSkillReport?.agentsRootAvailable ? ['agentsSharedSkills' as const] : [])]
    : []

  const startScan = async () => {
    setOrganizing(false)
    setNewInstructionState('inactive')
    setOrganizeSelection([])
    setSharedSkillsSelected(false)
    setLastBackupId(null)
    setRestoreError(null)
    const currentScanRunId = scanRunId.current + 1
    scanRunId.current = currentScanRunId
    setScanError(null)
    setScanState({ kind: 'preparing' })
    try {
      await waitForNextPaint()

      const kinds: ScanResourceKind[] = ['instruction', 'skill', 'mcp', 'plugin', 'apiKey']
      let report: ScanReport | undefined
      let sharedSkillReport: SharedSkillScanReport | undefined
      const visibleKinds: ScanResourceKind[] = []

      const sharedSkillResult = await scanSharedSkills(resourceSourceRegistry, nativeGateway)
      if (scanRunId.current !== currentScanRunId) return
      if (!sharedSkillResult.ok) {
        setScanState({ kind: 'idle' })
        setScanError(sharedSkillResult.error)
        return
      }
      sharedSkillReport = sharedSkillResult.value

      if (sharedSkillReport.agentsRootAvailable) {
        setScanState({
          activeKind: 'skill',
          activeSharedSkillSource: true,
          kind: 'scanning',
          sharedSkillReport,
          visibleKinds: [],
        })
        await waitForNextPaint()
        await waitFor(3_000)
        if (scanRunId.current !== currentScanRunId) return
      }

      for (let index = 0; index < kinds.length; index += 1) {
        if (scanRunId.current !== currentScanRunId) return
        const activeKind = kinds[index]
        setScanState({ activeKind, kind: 'scanning', report, sharedSkillReport, visibleKinds: [...visibleKinds] })
        await waitForNextPaint()
        if (scanRunId.current !== currentScanRunId) return
        if (index === 0 && !sharedSkillReport.agentsRootAvailable) {
          await waitFor(3_000)
          if (scanRunId.current !== currentScanRunId) return
        }

        const result = await scanUserResourceStage('claudeCli', activeKind, adapterRegistry, nativeGateway)
        if (scanRunId.current !== currentScanRunId) return
        if (!result.ok) {
          setScanState({ kind: 'idle' })
          setScanError(result.error)
          return
        }

        if (!result.value.claudeRootAvailable) {
          setScanState({ kind: 'ready', report: emptyScanReport(false), sharedSkillReport })
          return
        }

        report = mergeScanReports(report, result.value)
        visibleKinds.push(activeKind)
        setScanState({
          activeKind,
          kind: 'revealing',
          report,
          sharedSkillReport,
          visibleKinds: [...visibleKinds],
        })
        await waitFor(500)
      }
      if (scanRunId.current !== currentScanRunId) return
      setScanState({ kind: 'ready', report: report ?? emptyScanReport(true), sharedSkillReport })
    } catch {
      if (scanRunId.current !== currentScanRunId) return
      setScanState({ kind: 'idle' })
      setScanError({ code: 'scanFailed', params: {} })
    }
  }

  // 开发期临时入口：Logo 恢复本轮备份后返回第一步，后续正式设置页接管恢复能力。
  const returnToAgents = async () => {
    if (isRestoring) return
    if (lastBackupId) {
      setRestoring(true)
      const restoreResult = await restoreBackup(lastBackupId, nativeGateway)
      setRestoring(false)
      if (!restoreResult.ok) {
        setRestoreError(restoreResult.error)
        return
      }
      setLastBackupId(null)
    }
    scanRunId.current += 1
    setOrganizing(false)
    setNewInstructionState('inactive')
    setOrganizeSelection([])
    setSharedSkillsSelected(false)
    setScanError(null)
    setRestoreError(null)
    setScanState({ kind: 'idle' })
  }

  const resetWindowSize = async () => {
    if (!isTauriWindow()) return
    await getCurrentWindow().setSize(new LogicalSize(defaultWindowSize.width, defaultWindowSize.height))
  }

  return (
    <div className="initialization-shell">
      <button
        aria-label={t('debug.resetWindowSize')}
        className="window-size-debug"
        onClick={() => void resetWindowSize()}
        type="button"
      >
        {t('debug.windowSize', { height: windowSize.height, width: windowSize.width })}
      </button>
      <header className="initialization-header">
        <a
          aria-label={t('app.brandLabel')}
          className="initialization-brand"
          href="#agents"
          onClick={(event) => {
            event.preventDefault()
            void returnToAgents()
          }}
        >
          <img alt={t('app.brandAlt')} src="/asset/logo.png" />
        </a>
        <div className="initialization-status" role="status">{t('initialization.headerStatus')}</div>
      </header>

      {restoreError && <p className="restore-debug-error" role="alert">{t('backup.restoreFailed')}</p>}

      <main className="initialization-layout" id="agents">
        <aside aria-label={t('initialization.stepsLabel')} className="initialization-steps">
          <div className="initialization-step-list">
            <Step active={scanState.kind === 'idle'} completed={!isFinding} label={t('initialization.steps.agents')} number={1} status={isFinding ? t('initialization.finding') : t('initialization.done')} />
            <Step active={scanState.kind !== 'idle'} completed={scanState.kind === 'ready'} label={t('initialization.steps.scan')} number={2} status={scanState.kind === 'scanning' || scanState.kind === 'revealing' ? t('initialization.finding') : scanState.kind === 'ready' ? t('initialization.done') : undefined} />
            <Step active={isOrganizing && newInstructionState === 'inactive'} completed={newInstructionState !== 'inactive'} label={t('initialization.steps.organize')} number={3} />
            <Step active={newInstructionState === 'active'} completed={newInstructionState === 'done'} label={t('initialization.steps.newInstruction')} number={4} />
            <Step active={newInstructionState === 'done'} label={t('initialization.steps.done')} number={5} />
          </div>
          {isScopeTipsVisible && <ScopeTips onClose={() => setScopeTipsVisible(false)} />}
        </aside>

        <section aria-live="polite" className={`agent-discovery-panel${isOrganizing && newInstructionState === 'active' ? ' is-new-instruction' : ''}`}>
          {isOrganizing && newInstructionState === 'inactive' && scanState.kind === 'ready' ? <BackupStep
            agentIds={backupAgentIds}
            // 明文仅复用本次扫描的内存结果，供用户主动查看；不会进入整理请求或持久化。 / Plaintext stays in this scan's memory only for user-initiated viewing; it is neither persisted nor sent in organize requests.
            apiKeyValues={Object.fromEntries(scanState.report.resources
              .filter((resource) => resource.kind === 'apiKey')
              .map((resource) => [resource.name, resource.apiKey]))}
            onCreateBackup={(skillOriginalPaths, instructionOriginalPaths) => createOrganizeBackup(
              scanState.report,
              organizeSelection,
              adapterRegistry,
              resourceSourceRegistry,
              nativeGateway,
              sharedSkillSourceMode,
              skillOriginalPaths,
              instructionOriginalPaths,
              scanState.sharedSkillReport,
            )}
            onBackupCreated={(backup) => setLastBackupId(backup.backupId)}
            onPrepareInstructions={organizeSelection.includes('instruction')
              ? () => prepareInstructions(scanState.report, adapterRegistry, nativeGateway)
              : undefined}
            onOrganizeInstructions={organizeSelection.includes('instruction')
              ? (backup, prepared, decisions) => organizeInstructions(scanState.report, backup, prepared, decisions, adapterRegistry, nativeGateway)
              : undefined}
            onPrepareSkills={organizeSkillCandidates.length > 0
              ? () => prepareSkillCandidates(organizeSkillCandidates, nativeGateway)
              : undefined}
            onOrganizeSkills={organizeSkillCandidates.length > 0
              ? (backup, prepared, decisions) => organizePreparedSkills({ backupId: backup.backupId, candidates: prepared.candidates, decisions: [...decisions] }, nativeGateway)
              : undefined}
            onPrepareResources={organizeSelection.some((kind) => kind === 'mcp' || kind === 'plugin' || kind === 'apiKey')
              ? () => prepareResources(scanState.report, organizeSelection, adapterRegistry, nativeGateway)
              : undefined}
            onOrganizeResources={organizeSelection.some((kind) => kind === 'mcp' || kind === 'plugin' || kind === 'apiKey')
              ? (backup, prepared, decisions) => organizeResources(scanState.report, organizeSelection, backup, prepared, decisions, adapterRegistry, nativeGateway)
              : undefined}
            onRevealBackup={(path) => revealLocalFile({ boundary: 'ageneatBackup', path }, nativeGateway)}
            onContinueToNewInstruction={() => setNewInstructionState('active')}
          /> : isOrganizing && newInstructionState === 'active' && scanState.kind === 'ready' ? <NewInstructionStep
            nativeGateway={nativeGateway}
            onComplete={() => setNewInstructionState('done')}
            onPrepare={() => prepareNewInstruction(scanState.report, adapterRegistry, nativeGateway)}
            onSkip={() => setNewInstructionState('done')}
          /> : isOrganizing && newInstructionState === 'done' ? <section className="new-instruction-done"><h1>{t('initialization.steps.done')}</h1></section> : scanReportState && (
            <ScanReportView
              activeKind={scanReportState.kind === 'scanning' || scanReportState.kind === 'revealing' ? scanReportState.activeKind : undefined}
              report={scanReportState.kind === 'preparing' ? undefined : scanReportState.report}
              scanning={scanReportState.kind === 'scanning' || scanReportState.kind === 'revealing'}
              onRevealLocalFile={(path) => revealLocalFile({ boundary: 'userScan', path }, nativeGateway)}
              onRevealSharedSkillFile={(path) => revealLocalFile({ boundary: 'sharedSkillSource', path }, nativeGateway)}
              onOrganize={(selectedKinds, selectedSharedSkills) => {
                setOrganizeSelection(selectedKinds)
                setSharedSkillsSelected(selectedSharedSkills)
                setLastBackupId(null)
                setNewInstructionState('inactive')
                setOrganizing(true)
              }}
              sharedSkillReport={scanReportState.kind === 'preparing' ? undefined : scanReportState.sharedSkillReport}
              sharedSkillScanning={scanReportState.kind === 'scanning' && scanReportState.activeSharedSkillSource === true}
              sharedSourceResolved={scanReportState.kind !== 'preparing'}
              visibleKinds={scanReportState.kind === 'preparing' ? [] : scanReportState.kind === 'ready' ? undefined : scanReportState.visibleKinds}
            />
          )}
          {scanState.kind === 'idle' && isFinding && <FindingState />}
          {scanState.kind === 'idle' && discoveryState.kind === 'error' && <DiscoveryError code={discoveryState.error.code} />}
          {scanState.kind === 'idle' && discoveryState.kind === 'ready' && (
            <>
              {scanError && <ScanInterruptedNotice />}
              <InstalledAgents agents={installedAgents} canStartScan={canStartScan} onStartScan={() => void startScan()} />
            </>
          )}
        </section>
      </main>
    </div>
  )
}

function mergeScanReports(current: ScanReport | undefined, next: ScanReport): ScanReport {
  return {
    agentId: next.agentId,
    claudeRootAvailable: (current?.claudeRootAvailable ?? true) && next.claudeRootAvailable,
    resources: [...(current?.resources ?? []), ...next.resources],
    skippedPaths: [...new Set([...(current?.skippedPaths ?? []), ...next.skippedPaths])],
    symlinkPaths: [...new Set([...(current?.symlinkPaths ?? []), ...(next.symlinkPaths ?? [])])],
  }
}

function emptyScanReport(claudeRootAvailable: boolean): ScanReport {
  return { agentId: 'claudeCli', claudeRootAvailable, resources: [], skippedPaths: [], symlinkPaths: [] }
}

function waitFor(milliseconds: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds))
}

function waitForNextPaint() {
  return new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve())
    })
  })
}

function ScopeTips({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()

  return (
    <section aria-labelledby="scope-tips-title" className="scope-tips">
      <div className="scope-tips-heading">
        <h2 id="scope-tips-title">{t('initialization.scopeTips.title')}</h2>
        <button aria-label={t('initialization.scopeTips.close')} className="scope-tips-close" onClick={onClose} type="button">×</button>
      </div>
      <div className="scope-tip-group">
        <h3>{t('initialization.scopeTips.user.title')}</h3>
        <p>{t('initialization.scopeTips.user.description')}</p>
        <p>{t('initialization.scopeTips.user.advice')}</p>
      </div>
      <div className="scope-tip-group">
        <h3>{t('initialization.scopeTips.project.title')}</h3>
        <p>{t('initialization.scopeTips.project.description')}</p>
        <p>{t('initialization.scopeTips.project.advice')}</p>
      </div>
    </section>
  )
}

function useWindowSize() {
  const [windowSize, setWindowSize] = useState(() => ({ height: window.innerHeight, width: window.innerWidth }))

  useEffect(() => {
    if (!isTauriWindow()) {
      const updateBrowserWindowSize = () => setWindowSize({ height: window.innerHeight, width: window.innerWidth })

      window.addEventListener('resize', updateBrowserWindowSize)
      return () => window.removeEventListener('resize', updateBrowserWindowSize)
    }

    let active = true
    let unlisten: (() => void) | undefined
    const appWindow = getCurrentWindow()

    const updateNativeWindowSize = async () => {
      const [physicalSize, scaleFactor] = await Promise.all([appWindow.outerSize(), appWindow.scaleFactor()])
      const logicalSize = physicalSize.toLogical(scaleFactor)

      if (active) setWindowSize({ height: logicalSize.height, width: logicalSize.width })
    }

    void updateNativeWindowSize()
    void appWindow.onResized(() => void updateNativeWindowSize()).then((dispose) => {
      if (active) unlisten = dispose
      else dispose()
    })

    return () => {
      active = false
      unlisten?.()
    }
  }, [])

  return windowSize
}

function Step({ active = false, completed = false, label, number, status }: { active?: boolean; completed?: boolean; label: string; number: number; status?: string }) {
  const { t } = useTranslation()

  return (
    <div className={`initialization-step${active ? ' is-active' : ''}${completed ? ' is-completed' : ''}`}>
      <span className="step-label">{label}</span>
      <span className="step-number">{t('initialization.stepNumber', { number })}</span>
      {status && <span className="step-status">{completed && <span aria-hidden="true">✓</span>}{status}</span>}
    </div>
  )
}

function FindingState() {
  const { t } = useTranslation()
  return (
    <div className="discovery-content finding-content">
      <h1>{t('initialization.finding')}</h1>
      <div className="agent-card-list is-placeholder" aria-hidden="true">
        {[0, 1, 2, 3].map((index) => <div className="agent-card placeholder-card" key={index} />)}
      </div>
      <FooterMark />
    </div>
  )
}

function ScanInterruptedNotice() {
  const { t } = useTranslation()
  return <p className="scan-interrupted-notice" role="alert">{t('initialization.scanInterrupted')}</p>
}

function DiscoveryError({ code }: { code: AppError['code'] }) {
  const { t } = useTranslation()
  return (
    <div className="discovery-content error-content">
      <h1>{t('initialization.errorTitle')}</h1>
      <p>{t(`errors.${code}`)}</p>
      <p className="error-code">{t('initialization.errorCode', { code })}</p>
    </div>
  )
}

function InstalledAgents({ agents, canStartScan, onStartScan }: { agents: DiscoveredAgent[]; canStartScan: boolean; onStartScan: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="discovery-content installed-content">
      <h1>{t('initialization.installedTitle')}</h1>
      {agents.length > 0 ? (
        <div className="agent-card-list">
          {agents.map((agent) => {
            const translation = agentTranslationKeys[agent.agentId]
            return (
              <article className={`agent-card${agent.supported ? '' : ' is-unsupported'}`} data-tooltip={agent.supported ? undefined : t('initialization.comingSoon')} key={agent.agentId}>
                <div className="agent-icon-wrap">
                  <img alt="" className="agent-icon" src={translation.icon} />
                  {agent.supported && <span aria-label={t('initialization.installed')} className="installed-check">✓</span>}
                </div>
                <h2>{t(translation.name)}</h2>
              </article>
            )
          })}
        </div>
      ) : (
        <p className="empty-agent-state">{t('initialization.noAgents')}</p>
      )}
      <button className="start-scan-button" disabled={!canStartScan} onClick={onStartScan} type="button">{t('initialization.startScan')}</button>
      <FooterMark />
    </div>
  )
}

function FooterMark() {
  const { t } = useTranslation()
  return (
    <div className="support-mark">
      <div className="support-logo-list">
        {supportedAgents.map((agent) => {
          const translation = agentTranslationKeys[agent.id]
          const agentName = t(translation.name)

          return (
            <span
              aria-label={agentName}
              className="support-agent-logo"
              data-tooltip={agentName}
              key={agent.id}
              role="img"
            >
              <img alt="" src={translation.icon} />
            </span>
          )
        })}
      </div>
      <span>{t('initialization.supportAgent')}</span>
    </div>
  )
}
