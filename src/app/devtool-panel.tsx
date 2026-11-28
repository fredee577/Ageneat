import { invoke } from '@tauri-apps/api/core'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LogicalSize } from '@tauri-apps/api/dpi'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { restoreBackup } from '../application/restore-backup'
import { ActionDialog } from '../ui/components/action-dialog'
import { Button } from '../ui/components/button'
import { DevelopmentTools } from '../ui/features/debug/development-tools'
import { ComponentGallery } from '../ui/features/debug/component-gallery'
import type { DevtoolProps } from './devtool'

interface ProjectAgeneatCleanupResult {
  failedPaths: string[]
  removedPaths: string[]
}

export default function DevtoolPanel({ gateway, backupId, windowSize, onToggleLocale, onBackupRestored, onEnterDaily, onReturnToInitialization }: DevtoolProps) {
  const { t } = useTranslation()
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [clearingProjectAgeneat, setClearingProjectAgeneat] = useState(false)
  const [projectAgeneatCleanupDialog, setProjectAgeneatCleanupDialog] = useState(false)
  const [projectAgeneatCleanupError, setProjectAgeneatCleanupError] = useState<string | null>(null)
  const [projectAgeneatCleanupResult, setProjectAgeneatCleanupResult] = useState<ProjectAgeneatCleanupResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [, setOriginalBrandLogo] = useState(false)
  const languageBusy = useRef(false)
  const toggleLocale = async () => {
    if (languageBusy.current) return
    languageBusy.current = true
    setError(null)
    try { if (!await onToggleLocale()) setError(t('errors.operationFailed')) }
    catch { setError(t('errors.operationFailed')) }
    finally { languageBusy.current = false }
  }
  const busy = useRef(false)
  const enterDaily = async () => {
    if (busy.current) return
    busy.current = true
    setError(null)
    try {
      // 先保存完成状态，避免重启后再次进入初始化。 / Persist completion before navigation to keep restarts in daily mode.
      const result = await gateway.setInitializationStatus?.({ status: 'done', backupId: backupId ?? undefined })
      if (!result?.ok) { setError(t('errors.operationFailed')); return }
      setGalleryOpen(false)
      onEnterDaily()
    } catch { setError(t('errors.operationFailed')) }
    finally { busy.current = false }
  }
  const restore = async () => {
    if (busy.current || !backupId) return
    busy.current = true
    setRestoring(true)
    setError(null)
    try {
      const result = await restoreBackup(backupId, gateway)
      if (result.ok) onBackupRestored()
      else setError(t('backup.restoreFailed'))
    } catch { setError(t('backup.restoreFailed')) }
    finally { busy.current = false; setRestoring(false) }
  }
  const resetWindow = async () => {
    if (!('__TAURI_INTERNALS__' in window)) return
    try { await getCurrentWindow().setSize(new LogicalSize(1150, 800)) }
    catch { setError(t('errors.operationFailed')) }
  }
  const toggleBrandLogo = () => {
    setOriginalBrandLogo((current) => {
      const next = !current
      document.documentElement.dataset.brandLogo = next ? 'original' : 'name-logo'
      return next
    })
  }
  const clearProjectAgeneat = async () => {
    if (busy.current) return
    busy.current = true
    setClearingProjectAgeneat(true)
    setProjectAgeneatCleanupError(null)
    try {
      setProjectAgeneatCleanupResult(await invoke<ProjectAgeneatCleanupResult>('clear_all_project_ageneat'))
    } catch { setProjectAgeneatCleanupError(t('errors.operationFailed')) }
    finally { busy.current = false; setClearingProjectAgeneat(false) }
  }
  return <>
    {projectAgeneatCleanupDialog && <ActionDialog busy={clearingProjectAgeneat} title={t('debug.clearProjectAgeneat')} onClose={() => { if (!clearingProjectAgeneat) setProjectAgeneatCleanupDialog(false) }} footer={projectAgeneatCleanupResult
      ? <Button onClick={() => { setProjectAgeneatCleanupDialog(false); setProjectAgeneatCleanupResult(null) }}>{t('debug.clearProjectAgeneatClose')}</Button>
      : <><Button disabled={clearingProjectAgeneat} variant="secondary" onClick={() => setProjectAgeneatCleanupDialog(false)}>{t('debug.clearProjectAgeneatCancel')}</Button><Button disabled={clearingProjectAgeneat} onClick={() => void clearProjectAgeneat()}>{t(clearingProjectAgeneat ? 'debug.clearProjectAgeneatRunning' : 'debug.clearProjectAgeneatConfirm')}</Button></>}>
      <p>{t('debug.clearProjectAgeneatDescription')}</p>
      {projectAgeneatCleanupResult && <p role="status">{t('debug.clearProjectAgeneatSuccess', { count: projectAgeneatCleanupResult.removedPaths.length })}</p>}
      {projectAgeneatCleanupResult && projectAgeneatCleanupResult.failedPaths.length > 0 && <p role="alert">{t('debug.clearProjectAgeneatFailed', { count: projectAgeneatCleanupResult.failedPaths.length })}</p>}
      {projectAgeneatCleanupError && <p role="alert">{projectAgeneatCleanupError}</p>}
    </ActionDialog>}
    {galleryOpen && <div data-custom-scrollbar style={{ position: 'fixed', inset: 0, overflow: 'auto', background: 'var(--background)', zIndex: 29 }}><ComponentGallery onClose={() => setGalleryOpen(false)} /></div>}
    <DevelopmentTools onToggleLocale={toggleLocale} errorMessage={error} hasBackup={backupId !== null} isRestoring={restoring}
      onClearProjectAgeneat={() => { setProjectAgeneatCleanupError(null); setProjectAgeneatCleanupResult(null); setProjectAgeneatCleanupDialog(true) }}
      onToggleBrandLogo={toggleBrandLogo}
      onOpenComponentGallery={() => setGalleryOpen(true)} onResetWindowSize={() => void resetWindow()}
      onRestoreBackup={restore} windowSize={windowSize}
      onEnterDaily={() => void enterDaily()}
      onReturnToInitialization={() => { setGalleryOpen(false); setError(null); onReturnToInitialization() }} />
  </>
}
