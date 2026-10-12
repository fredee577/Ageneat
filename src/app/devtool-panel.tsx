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
  const [, setOriginalBrandLogo] = useState(false)
  const busy = useRef(false)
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
    {galleryOpen && <div style={{ position: 'fixed', inset: 0, overflow: 'auto', background: 'var(--background)', zIndex: 29 }}><ComponentGallery onClose={() => setGalleryOpen(false)} /></div>}
    <DevelopmentTools errorMessage={error} hasBackup={backupId !== null} isRestoring={restoring}
      onToggleBrandLogo={toggleBrandLogo}
      onOpenComponentGallery={() => setGalleryOpen(true)} onResetWindowSize={() => void resetWindow()}
      onRestoreBackup={restore} windowSize={windowSize}
      onEnterDaily={() => { setGalleryOpen(false); onEnterDaily() }}
      onReturnToInitialization={() => { setGalleryOpen(false); setError(null); onReturnToInitialization() }} />
  </>
}
