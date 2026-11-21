import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import type { AppUpdater } from '../../../application/updates/app-updater'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'


const UpdateContext = createContext<AppUpdater | null>(null)
export function AppUpdateProvider({ updater, children }: { updater: AppUpdater; children: ReactNode }) {
  return <UpdateContext.Provider value={updater}>{children}<UpdateDialogs updater={updater} /></UpdateContext.Provider>
}
function UpdateDialogs({ updater }: { updater: AppUpdater }) {
  const state = useSyncExternalStore(updater.subscribe, updater.getSnapshot, updater.getSnapshot)
  const { t } = useTranslation()
  const busy = state.phase === 'installing' || state.phase === 'restarting'
  if (busy) return createPortal(<ActionDialog title={t(`appUpdate.${state.phase}`)} onClose={() => {}} busy footer={null} modalClassName="modal--standard modal-app-update" initialFocus="container"><div className="app-update-install"><span className="app-update-spinner" /><span>{t('appUpdate.keepOpen')}</span></div></ActionDialog>, document.body)
  if (state.phase === 'error' && state.update) return createPortal(<ActionDialog title={t('appUpdate.failed')} onClose={() => updater.dismissError()} footer={<><Button variant="secondary" onClick={() => updater.dismissError()}>{t('appUpdate.close')}</Button><Button onClick={() => { void updater.install() }}>{t('appUpdate.retry')}</Button></>} modalClassName="modal--standard modal-app-update"><p role="alert">{t(`appUpdate.errors.${state.error}`, { defaultValue: t('appUpdate.errors.downloadFailed') })}</p></ActionDialog>, document.body)
  if (!state.completed) return null
  return <ReleaseNotesDialog title={t('appUpdate.updated', { version: state.completed.version })} notes={state.completed.notes} onClose={() => { void updater.dismissCompleted() }} error={state.error === 'storage' ? t('appUpdate.errors.storage') : undefined} />
}
function ReleaseNotesDialog({ title, notes, onClose, error }: { title: string; notes: string; onClose: () => void; error?: string }) {
  const { t } = useTranslation()
  return createPortal(<ActionDialog title={title} onClose={onClose} footer={<Button onClick={onClose}>{t('appUpdate.close')}</Button>} modalClassName="modal--standard modal-app-update"><div className="app-update-notes"><ReactMarkdown allowedElements={['p', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'strong', 'em', 'code', 'pre', 'blockquote', 'hr', 'br']} unwrapDisallowed>{notes || t('appUpdate.noNotes')}</ReactMarkdown></div>{error && <p role="alert">{error}</p>}</ActionDialog>, document.body)
}
export function AppUpdateControl() {
  const updater = useContext(UpdateContext)
  return updater ? <UpdateControl updater={updater} /> : null
}
function UpdateControl({ updater }: { updater: AppUpdater }) {
  const [showNotes, setShowNotes] = useState(false)
  const state = useSyncExternalStore(updater.subscribe, updater.getSnapshot, updater.getSnapshot)
  const { t } = useTranslation()
  if (['downloading', 'installing', 'restarting'].includes(state.phase)) {
    const percent = state.total ? Math.min(100, state.downloaded / state.total * 100) : null
    return <div className="home-update-progress" aria-live="polite"><div><span>{t(`appUpdate.${state.phase}`)}</span><span>{percent === null ? `${(state.downloaded / 1048576).toFixed(1)} MB` : `${percent.toFixed(1)}%`}</span></div><progress max={100} value={percent ?? undefined} /></div>
  }
  return state.update ? <div className="home-update-actions"><Button className="home-update-button" onClick={() => { void updater.install() }}><i className="home-update-icon" aria-hidden="true" />{t('appUpdate.update')}</Button></div> : <><button type="button" className="home-release-notes" disabled={!state.latestVersion} onClick={() => setShowNotes(true)}>{t('appUpdate.releaseNotes')}</button>{showNotes && <ReleaseNotesDialog title={t('appUpdate.releaseNotes')} notes={state.latestNotes} onClose={() => setShowNotes(false)} />}</>
}
export function LatestAppVersion() {
  const updater = useContext(UpdateContext)
  return updater ? <LatestVersion updater={updater} /> : <span className="empty-value">-</span>
}
function LatestVersion({ updater }: { updater: AppUpdater }) {
  const state = useSyncExternalStore(updater.subscribe, updater.getSnapshot, updater.getSnapshot)
  const { t } = useTranslation()
  const busy = ['checking', 'downloading', 'installing', 'restarting'].includes(state.phase)
  const failed = state.phase === 'error' && !state.update
  return <span className="home-version__latest"><button type="button" className="agents-details__refresh" aria-label={t('agentsPage.checkForUpdates')} title={t('agentsPage.checkForUpdates')} disabled={busy} onClick={() => { void updater.check() }}><span aria-hidden="true" className={`agents-details__refresh-icon${state.phase === 'checking' ? ' is-checking' : ''}`} /></button>{failed ? <button className="agents-details__retry" onClick={() => { void updater.check() }}>{t('agentsPage.versionFailed')}</button> : state.latestVersion ?? <span className="empty-value">-</span>}</span>
}
