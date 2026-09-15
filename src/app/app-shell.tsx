import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LogicalSize } from '@tauri-apps/api/dpi'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { findInstalledAgents, type DiscoveredAgent } from '../application/find-installed-agents'
import { revealLocalFile } from '../application/local-file-actions'
import { scanUserResourceStage } from '../application/resource-scan'
import { enrichScanLibraryStatus, enrichSharedSkillLibraryStatus } from '../application/scan-library-status'
import { scanSharedSkills } from '../application/shared-skill-scan'
import { createOrganizeBackup } from '../application/create-user-backup'
import { organizeInstructions, prepareInstructions } from '../application/organize-instructions'
import { organizePreparedSkills, prepareSkillCandidates } from '../application/organize-skills'
import { organizeResources, prepareResources } from '../application/organize-resources'
import { restoreBackup } from '../application/restore-backup'
import { prepareNewInstruction } from '../application/new-instruction-prepare'
import { applyNewInstructionToSessionLoad, createSessionLoadSummaries, type SessionLoadSummary } from '../application/session-load-summary'
import type { AppError } from '../contracts/app-error'
import type { InitializationStatus } from '../contracts/initialization'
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
import { DoneStep } from '../ui/features/done/done-step'
import { DailyShell } from '../ui/features/daily/daily-shell'
import { DevelopmentTools } from '../ui/features/debug/development-tools'
import { LoadingDots } from '../ui/components/loading-dots'
import { AppTopBar } from '../ui/components/app-top-bar'
import { Button } from '../ui/components/button'
import { Modal } from '../ui/components/modal'
import { isDevelopmentDiagnostics } from './development-diagnostics'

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

type ApplicationMode = 'checking' | 'initialization' | 'daily'
type InterruptedOrganizeBackup = { backupId: string, backupPath: string }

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
  const [applicationMode, setApplicationMode] = useState<ApplicationMode>('checking')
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
  const [sessionLoadSummaries, setSessionLoadSummaries] = useState<SessionLoadSummary[]>([])
  const [restoreError, setRestoreError] = useState<AppError | null>(null)
  const [initializationRecoveryError, setInitializationRecoveryError] = useState<AppError | null>(null)
  const [isRecoveryBlocked, setRecoveryBlocked] = useState(false)
  const [interruptedOrganizeBackup, setInterruptedOrganizeBackup] = useState<InterruptedOrganizeBackup | null>(null)
  const [isConfirmingOrganizeRecovery, setConfirmingOrganizeRecovery] = useState(false)
  const [isRestoring, setRestoring] = useState(false)
  // Done 页持久化成功后才完成 Step 5 / Step 5 completes only after Done persistence succeeds.
  const [initializationCompletionState, setInitializationCompletionState] = useState<'idle' | 'finishing' | 'done'>('idle')
  const scanRunId = useRef(0)
  const completionWriteStarted = useRef(false)
  const windowSize = useWindowSize()
  const nativeGateway = useMemo(() => new TauriNativeGateway(), [])
  const adapterRegistry = useMemo(() => createAdapterRegistry(), [])
  const resourceSourceRegistry = useMemo(() => createResourceSourceRegistry(), [])

  useEffect(() => {
    let active = true

    void (async () => {
      const result = nativeGateway.getInitializationStatus
        ? await nativeGateway.getInitializationStatus()
        : { ok: true as const, value: { status: 'findAgent' as const } }
      if (!active) return
      if (!result.ok) {
        setInitializationRecoveryError(result.error)
        setRecoveryBlocked(true)
        setApplicationMode('initialization')
        return
      }
      if (result.value.status === 'done') {
        setApplicationMode('daily')
        return
      }
      if (result.value.status === 'organize') {
        // 整理中断会改动原生资源，必须由用户确认后才执行回滚。 / Organize interruption mutates native resources, so recovery requires user confirmation.
        const backupId = result.value.backupId ?? 'unknown'
        setInterruptedOrganizeBackup({
          backupId,
          backupPath: result.value.backupPath ?? `~/.ageneat/backups/${backupId}`,
        })
        setRecoveryBlocked(true)
        setApplicationMode('initialization')
        return
      }
      const recovered = nativeGateway.recoverInterruptedInitialization
        ? await nativeGateway.recoverInterruptedInitialization()
        : result
      if (!active) return
      if (!recovered.ok) {
        setInitializationRecoveryError(recovered.error)
        setRecoveryBlocked(true)
        setApplicationMode('initialization')
        return
      }
      if (recovered.value.status === 'newInstruction') {
        // 已跨过查找阶段，恢复页面时仅标记完成，避免重新扫描 Agent。 / Agent discovery already finished, so mark it complete without scanning again.
        setDiscoveryState({ kind: 'ready', agents: [] })
        setScanState({ kind: 'ready', report: emptyScanReport(true) })
        setOrganizing(true)
        setNewInstructionState('active')
      }
      setApplicationMode('initialization')
    })()

    return () => {
      active = false
    }
  }, [nativeGateway])

  useEffect(() => {
    if (applicationMode !== 'initialization' || newInstructionState === 'active' || isRecoveryBlocked) return
    let active = true

    void (async () => {
      const stage = await setInitializationStage('findAgent')
      if (!active) return
      if (!stage.ok) {
        setInitializationRecoveryError(stage.error)
        return
      }
      // 查找与动画并行，确保首次结果不会跳过 finding 状态。 / Run discovery alongside the animation so first results never skip finding.
      const [result] = await Promise.all([
        findInstalledAgents(nativeGateway, adapterRegistry),
        waitFor(3_000),
      ])
      if (!active) return
      setDiscoveryState(result.ok ? { kind: 'ready', agents: result.value } : { kind: 'error', error: result.error })
    })()

    return () => {
      active = false
    }
  }, [adapterRegistry, applicationMode, isRecoveryBlocked, nativeGateway, newInstructionState])

  const setInitializationStage = async (status: InitializationStatus, backupId?: string) => {
    if (!nativeGateway.setInitializationStatus) return { ok: true as const, value: { status, backupId } }
    return nativeGateway.setInitializationStatus({ status, backupId })
  }

  const confirmOrganizeRecovery = async () => {
    if (isConfirmingOrganizeRecovery || !nativeGateway.recoverInterruptedInitialization) return
    setConfirmingOrganizeRecovery(true)
    const recovered = await nativeGateway.recoverInterruptedInitialization()
    setConfirmingOrganizeRecovery(false)
    if (!recovered.ok) {
      setInitializationRecoveryError(recovered.error)
      return
    }
    setInterruptedOrganizeBackup(null)
    setInitializationRecoveryError(null)
    setDiscoveryState({ kind: 'finding' })
    setScanState({ kind: 'idle' })
    setRecoveryBlocked(false)
  }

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
    const stage = await setInitializationStage('scan')
    if (!stage.ok) {
      setInitializationRecoveryError(stage.error)
      return
    }
    setOrganizing(false)
    setNewInstructionState('inactive')
    setInitializationCompletionState('idle')
    setOrganizeSelection([])
    setSharedSkillsSelected(false)
    setLastBackupId(null)
    setSessionLoadSummaries([])
    completionWriteStarted.current = false
    setRestoreError(null)
    setInitializationRecoveryError(null)
    setRecoveryBlocked(false)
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
      const completedReport = report
        ? await enrichScanLibraryStatus(report, adapterRegistry, nativeGateway)
        : emptyScanReport(true)
      const completedSharedSkillReport = sharedSkillReport?.agentsRootAvailable
        ? await enrichSharedSkillLibraryStatus(sharedSkillReport, resourceSourceRegistry, nativeGateway)
        : sharedSkillReport
      if (scanRunId.current !== currentScanRunId) return
      setScanState({ kind: 'ready', report: completedReport, sharedSkillReport: completedSharedSkillReport })
    } catch {
      if (scanRunId.current !== currentScanRunId) return
      setScanState({ kind: 'idle' })
      setScanError({ code: 'scanFailed', params: {} })
    }
  }

  const restoreCurrentBackup = async () => {
    if (isRestoring) return
    if (!lastBackupId) return
    setRestoring(true)
    const restoreResult = await restoreBackup(lastBackupId, nativeGateway)
    setRestoring(false)
    if (!restoreResult.ok) {
      setRestoreError(restoreResult.error)
      return
    }
    setLastBackupId(null)
    setRestoreError(null)
  }

  const returnToInitializationStep = () => {
    setSessionLoadSummaries([])
    scanRunId.current += 1
    completionWriteStarted.current = false
    setApplicationMode('initialization')
    setOrganizing(false)
    setNewInstructionState('inactive')
    setInitializationCompletionState('idle')
    setOrganizeSelection([])
    setSharedSkillsSelected(false)
    setScanError(null)
    setRestoreError(null)
    setInitializationRecoveryError(null)
    setInterruptedOrganizeBackup(null)
    setRecoveryBlocked(false)
    setScanState({ kind: 'idle' })
  }

  const resetWindowSize = async () => {
    if (!isTauriWindow()) return
    await getCurrentWindow().setSize(new LogicalSize(defaultWindowSize.width, defaultWindowSize.height))
  }

  const markInitializationCompleted = async () => {
    if (!nativeGateway.completeInitialization || completionWriteStarted.current) return
    completionWriteStarted.current = true
    setInitializationCompletionState('finishing')
    const result = await nativeGateway.completeInitialization()
    if (!result.ok) {
      completionWriteStarted.current = false
      setInitializationCompletionState('idle')
      return
    }
    setInitializationCompletionState('done')
  }

  const beginNewInstruction = () => {
    setNewInstructionState('active')
  }

  const beginOrganizeStage = async (backupId: string) => setInitializationStage('organize', backupId)

  const developmentTools = isDevelopmentDiagnostics ? <DevelopmentTools
    errorMessage={restoreError ? t('backup.restoreFailed') : null}
    hasBackup={lastBackupId !== null}
    isRestoring={isRestoring}
    onEnterDaily={() => setApplicationMode('daily')}
    onResetWindowSize={() => void resetWindowSize()}
    onRestoreBackup={restoreCurrentBackup}
    onReturnToInitialization={returnToInitializationStep}
    windowSize={windowSize}
  /> : null

  if (applicationMode === 'checking') return <><div className="application-loading" aria-busy="true" />{developmentTools}</>
  if (applicationMode === 'daily') return <><DailyShell />{developmentTools}</>

  return (
    <div className="initialization-shell">
      {developmentTools}
      {interruptedOrganizeBackup && <InterruptedOrganizeRecoveryDialog
        backupPath={interruptedOrganizeBackup.backupPath}
        isConfirming={isConfirmingOrganizeRecovery}
        onConfirm={() => void confirmOrganizeRecovery()}
        onReveal={() => void revealLocalFile({ boundary: 'ageneatBackup', path: interruptedOrganizeBackup.backupPath }, nativeGateway)}
      />}
      <AppTopBar>
        <div className="initialization-status" role="status">{t('initialization.headerStatus')}<LoadingDots /></div>
      </AppTopBar>

      <main className="initialization-layout" id="agents">
        <aside aria-label={t('initialization.stepsLabel')} className="initialization-steps">
          <div className="initialization-step-list">
            <Step active={scanState.kind === 'idle'} completed={!isFinding} label={t('initialization.steps.agents')} number={1} status={isFinding ? <>{t('initialization.finding')}<LoadingDots /></> : t('initialization.done')} />
            <Step active={scanState.kind !== 'idle'} completed={scanState.kind === 'ready'} label={t('initialization.steps.scan')} number={2} status={scanState.kind === 'ready' ? t('initialization.done') : scanState.kind === 'idle' ? undefined : <>{t('initialization.scanning')}<LoadingDots /></>} />
            <Step active={isOrganizing && newInstructionState === 'inactive'} completed={newInstructionState !== 'inactive'} label={t('initialization.steps.organize')} number={3} status={newInstructionState !== 'inactive' ? t('initialization.done') : isOrganizing ? <>{t('initialization.organizing')}<LoadingDots /></> : undefined} />
            <Step active={newInstructionState === 'active'} completed={newInstructionState === 'done'} label={t('initialization.steps.newInstruction')} number={4} status={newInstructionState === 'done' ? t('initialization.done') : newInstructionState === 'active' ? <>{t('initialization.setting')}<LoadingDots /></> : undefined} />
            <Step active={newInstructionState === 'done' && initializationCompletionState !== 'done'} completed={initializationCompletionState === 'done'} label={t('initialization.steps.done')} number={5} status={newInstructionState === 'done' ? initializationCompletionState === 'done' ? t('initialization.done') : <>{t('initialization.finishing')}<LoadingDots /></> : undefined} />
          </div>
          {isScopeTipsVisible && <ScopeTips onClose={() => setScopeTipsVisible(false)} />}
        </aside>

        <section aria-live="polite" className={`agent-discovery-panel${isOrganizing && newInstructionState === 'active' ? ' is-new-instruction' : ''}`}>
          {initializationRecoveryError && <InitializationRecoveryError code={initializationRecoveryError.code} />}
          {isOrganizing && newInstructionState === 'inactive' && scanState.kind === 'ready' ? <BackupStep
            agentIds={backupAgentIds}
            // 明文仅复用本次扫描的内存结果，供用户主动查看；不会进入整理请求或持久化。 / Plaintext stays in this scan's memory only for user-initiated viewing; it is neither persisted nor sent in organize requests.
            apiKeyValues={Object.fromEntries(scanState.report.resources
              .filter((resource) => resource.kind === 'apiKey')
              .map((resource) => [resource.name, resource.apiKey]))}
            onCreateBackup={async (skillOriginalPaths, instructionOriginalPaths) => {
              const stage = await setInitializationStage('backup')
              if (!stage.ok) return stage
              const backup = await createOrganizeBackup(
                scanState.report,
                organizeSelection,
                adapterRegistry,
                resourceSourceRegistry,
                nativeGateway,
                sharedSkillSourceMode,
                skillOriginalPaths,
                instructionOriginalPaths,
                scanState.sharedSkillReport,
              )
              if (!backup.ok) return backup
              const conflictStage = await setInitializationStage('conflictCheck', backup.value.backupId)
              if (!conflictStage.ok) return { ok: false as const, error: conflictStage.error }
              return backup
            }}
            onBackupCreated={(backup) => setLastBackupId(backup.backupId)}
            onPrepareInstructions={organizeSelection.includes('instruction')
              ? () => prepareInstructions(scanState.report, adapterRegistry, nativeGateway)
              : undefined}
            onOrganizeInstructions={organizeSelection.includes('instruction')
              ? async (backup, prepared) => {
                const stage = await beginOrganizeStage(backup.backupId)
                return stage.ok
                    ? organizeInstructions(scanState.report, backup, prepared, adapterRegistry, nativeGateway)
                    : { ok: false as const, error: stage.error }
                }
              : undefined}
            onPrepareSkills={organizeSkillCandidates.length > 0
              ? () => prepareSkillCandidates(organizeSkillCandidates, nativeGateway)
              : undefined}
            onOrganizeSkills={organizeSkillCandidates.length > 0
              ? async (backup, prepared, decisions) => {
                  const stage = await beginOrganizeStage(backup.backupId)
                  return stage.ok
                    ? organizePreparedSkills({ backupId: backup.backupId, candidates: prepared.candidates, decisions: [...decisions] }, nativeGateway)
                    : { ok: false as const, error: stage.error }
                }
              : undefined}
            onPrepareResources={organizeSelection.some((kind) => kind === 'mcp' || kind === 'plugin' || kind === 'apiKey')
              ? () => prepareResources(scanState.report, organizeSelection, adapterRegistry, nativeGateway)
              : undefined}
            onOrganizeResources={organizeSelection.some((kind) => kind === 'mcp' || kind === 'plugin' || kind === 'apiKey')
              ? async (backup, prepared, decisions) => {
                  const stage = await beginOrganizeStage(backup.backupId)
                  return stage.ok
                    ? organizeResources(scanState.report, organizeSelection, backup, prepared, decisions, adapterRegistry, nativeGateway)
                    : { ok: false as const, error: stage.error }
                }
              : undefined}
            onRevealBackup={(path) => revealLocalFile({ boundary: 'ageneatBackup', path }, nativeGateway)}
            onRevealConflictPath={(reference) => revealLocalFile(reference, nativeGateway)}
            onOrganizationComplete={async (execution) => {
              const stage = await setInitializationStage('newInstruction')
              if (!stage.ok) {
                setInitializationRecoveryError(stage.error)
                return
              }
              setSessionLoadSummaries(createSessionLoadSummaries(scanState.report, execution))
            }}
            onContinueToNewInstruction={beginNewInstruction}
          /> : isOrganizing && newInstructionState === 'active' && scanState.kind === 'ready' ? <NewInstructionStep
            nativeGateway={nativeGateway}
            onComplete={({ estimatedTokens }) => {
              setSessionLoadSummaries((current) => applyNewInstructionToSessionLoad(current, scanState.report.agentId, estimatedTokens))
              setNewInstructionState('done')
            }}
            onPrepare={() => prepareNewInstruction(scanState.report, adapterRegistry, nativeGateway)}
            onSkip={() => setNewInstructionState('done')}
          /> : isOrganizing && newInstructionState === 'done' ? <DoneStep onEnter={() => void markInitializationCompleted()} onStartAgeneat={() => setApplicationMode('daily')} summaries={sessionLoadSummaries} /> : scanReportState && (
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
                setSessionLoadSummaries([])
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

function InitializationRecoveryError({ code }: { code: string }) {
  return <section className="scan-interrupted-notice" role="alert">
    <p>Initialization recovery failed.</p>
    <p className="error-code">Diagnostic code: {code}</p>
  </section>
}

function InterruptedOrganizeRecoveryDialog({ backupPath, isConfirming, onConfirm, onReveal }: { backupPath: string, isConfirming: boolean, onConfirm: () => void, onReveal: () => void }) {
  const { t } = useTranslation()

  return <Modal
    className="initialization-recovery-confirm"
    footer={<Button disabled={isConfirming} onClick={onConfirm}>
      {t(isConfirming ? 'initialization.interruptedOrganize.restoring' : 'initialization.interruptedOrganize.confirm')}
    </Button>}
    title={<><img alt="" src="/asset/icon/circle-alert.svg" />{t('initialization.interruptedOrganize.title')}</>}
    titleId="interrupted-organize-title"
  >
      <p>{t('initialization.interruptedOrganize.description')}</p>
      <p>{t('initialization.interruptedOrganize.backupPath')} <Button aria-label={t('localFileActions.reveal')} className="initialization-recovery-path" onClick={onReveal} title={t('localFileActions.reveal')} variant="text">{backupPath}</Button></p>
  </Modal>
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

function Step({ active = false, completed = false, label, number, status }: { active?: boolean; completed?: boolean; label: string; number: number; status?: ReactNode }) {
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
      <h1>{t('initialization.finding')}<LoadingDots /></h1>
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
      <Button className="start-scan-button" disabled={!canStartScan} onClick={onStartScan}>{t('initialization.startScan')}</Button>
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
