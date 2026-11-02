import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

export function DevelopmentTools({
  onToggleLocale,
  errorMessage,
  hasBackup,
  isRestoring,
  onClearProjectAgeneat,
  onToggleBrandLogo,
  onResetWindowSize,
  onEnterDaily,
  onOpenComponentGallery,
  onRestoreBackup,
  onReturnToInitialization,
  windowSize,
}: {
  onToggleLocale: () => Promise<void>
  errorMessage: string | null
  hasBackup: boolean
  isRestoring: boolean
  onClearProjectAgeneat: () => void
  onToggleBrandLogo: () => void
  onResetWindowSize: () => void
  onEnterDaily: () => void
  onOpenComponentGallery: () => void
  onRestoreBackup: () => Promise<void>
  onReturnToInitialization: () => void
  windowSize: { height: number, width: number }
}) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!isOpen) return
    const closeWhenClickingOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeWhenClickingOutside)
    return () => document.removeEventListener('pointerdown', closeWhenClickingOutside)
  }, [isOpen])

  return <div ref={rootRef} style={rootStyle}>
    <button
      aria-expanded={isOpen}
      aria-label={t('debug.openMenu')}
      onClick={() => setOpen((current) => !current)}
      style={triggerStyle}
      type="button"
    >
      {t('debug.windowSize', windowSize)}
    </button>
    <div style={{ textAlign: 'right', lineHeight: 1, marginTop: 3 }}>
      <button type="button" style={triggerStyle} onClick={() => void onToggleLocale()}>EN / CN</button>
    </div>
    {isOpen && <div style={menuStyle}>
      <button onClick={onResetWindowSize} style={menuButtonStyle} type="button">{t('debug.resetWindowSize')}</button>
      <button onClick={onToggleBrandLogo} style={menuButtonStyle} type="button">{t('debug.toggleBrandLogo')}</button>
      <button onClick={() => { setOpen(false); onClearProjectAgeneat() }} style={menuButtonStyle} type="button">{t('debug.clearProjectAgeneat')}</button>
      <button onClick={onOpenComponentGallery} style={menuButtonStyle} type="button">{t('debug.openComponentGallery')}</button>
      <button onClick={onEnterDaily} style={menuButtonStyle} type="button">{t('debug.enterDaily')}</button>
      <button disabled={!hasBackup || isRestoring} onClick={() => void onRestoreBackup()} style={{ ...menuButtonStyle, ...(!hasBackup || isRestoring ? disabledMenuButtonStyle : {}) }} type="button">{t('debug.restoreBackup')}</button>
      <button onClick={onReturnToInitialization} style={menuButtonStyle} type="button">{t('debug.returnToInitialization')}</button>
      {isRestoring && <span style={menuStatusStyle}>{t('backup.status.running')}</span>}
      {errorMessage && <span role="alert" style={menuErrorStyle}>{errorMessage}</span>}
    </div>}
  </div>
}

const rootStyle: CSSProperties = { position: 'fixed', right: 0, top: 0, zIndex: 30 }
const triggerStyle: CSSProperties = { appearance: 'none', background: 'transparent', border: 0, color: 'var(--foreground-muted)', cursor: 'pointer', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', fontSize: 8, lineHeight: 1, padding: 0 }
// 菜单绝对定位，展开时不改变入口的位置。 / Absolute positioning keeps the trigger fixed when the menu opens.
const menuStyle: CSSProperties = { background: 'var(--primary)', border: '1px solid #444', borderRadius: '8px 0 0 8px', display: 'grid', gap: 2, marginTop: 3, minWidth: 190, padding: 5, position: 'absolute', right: 0, top: '100%' }
const menuButtonStyle: CSSProperties = { background: 'transparent', border: 0, borderRadius: 5, color: 'var(--primary-foreground)', cursor: 'pointer', fontSize: 10, padding: '7px 8px', textAlign: 'left' }
const disabledMenuButtonStyle: CSSProperties = { color: '#777', cursor: 'not-allowed' }
const menuStatusStyle: CSSProperties = { color: 'var(--foreground-muted)', fontSize: 9, padding: '2px 8px 4px' }
const menuErrorStyle: CSSProperties = { color: 'var(--danger-border)', fontSize: 9, lineHeight: 1.35, padding: '2px 8px 4px' }
