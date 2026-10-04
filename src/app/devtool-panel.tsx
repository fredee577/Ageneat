import { invoke } from '@tauri-apps/api/core'
import { ActionDialog } from '../ui/components/action-dialog'
import { Button } from '../ui/components/button'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LogicalSize } from '@tauri-apps/api/dpi'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { restoreBackup } from '../application/restore-backup'
import { DevelopmentTools } from '../ui/features/debug/development-tools'
import { ComponentGallery } from '../ui/features/debug/component-gallery'
import type { DevtoolProps } from './devtool'

export default function DevtoolPanel({ gateway, backupId, windowSize, onBackupRestored, onEnterDaily, onReturnToInitialization }: DevtoolProps) {
  const { t } = useTranslation()
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cleanupDialog, setCleanupDialog] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [cleanupDone, setCleanupDone] = useState(false)
  const [cleanupError, setCleanupError] = useState(false)
  const [, setOriginalBrandLogo] = useState(false)
  const busy = useRef(false)
  const clearApiKeys = async () => {
    if (busy.current) return
    busy.current = true
    setClearing(true)
    setCleanupError(false)
    try { await invoke('devtool_clear_api_keys'); setCleanupDone(true) }
    catch { setCleanupError(true) }
    finally { busy.current = false; setClearing(false) }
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
  return <>
    {cleanupDialog && <div style={{ position: 'fixed', inset: 0, zIndex: 31 }}><ActionDialog title={t('debug.clearApiKeys')} busy={clearing} onClose={() => setCleanupDialog(false)} footer={cleanupDone
      ? <Button onClick={() => setCleanupDialog(false)}>{t('debug.cleanupClose')}</Button>
      : <><Button disabled={clearing} variant="secondary" onClick={() => setCleanupDialog(false)}>{t('debug.cleanupCancel')}</Button><Button disabled={clearing} onClick={() => void clearApiKeys()}>{t(clearing ? 'debug.cleanupRunning' : 'debug.cleanupConfirm')}</Button></>}>
      <p>{t(cleanupDone ? 'debug.cleanupSuccess' : 'debug.cleanupDescription')}</p>
      {cleanupError && <p role="alert">{t('debug.cleanupFailed')}</p>}
    </ActionDialog></div>}
    {galleryOpen && <div style={{ position: 'fixed', inset: 0, overflow: 'auto', background: 'var(--background)', zIndex: 29 }}><ComponentGallery onClose={() => setGalleryOpen(false)} /></div>}
    <DevelopmentTools errorMessage={error} hasBackup={backupId !== null} isRestoring={restoring || clearing}
      onClearApiKeys={() => { if (busy.current) return; setCleanupDone(false); setCleanupError(false); setCleanupDialog(true) }}
      onToggleBrandLogo={toggleBrandLogo}
      onOpenComponentGallery={() => setGalleryOpen(true)} onResetWindowSize={() => void resetWindow()}
      onRestoreBackup={restore} windowSize={windowSize}
      onEnterDaily={() => { setGalleryOpen(false); onEnterDaily() }}
      onReturnToInitialization={() => { setGalleryOpen(false); setError(null); onReturnToInitialization() }} />
  </>
}
