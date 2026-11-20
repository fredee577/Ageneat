import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import type { AppUpdater } from '../../../application/updates/app-updater'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'

const setupErrors = new Set(['authentication', 'credentialReadFailed', 'releaseUnavailable', 'configuration', 'developmentBuild'])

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
  return createPortal(<ActionDialog title={t('appUpdate.updated', { version: state.completed.version })} onClose={() => { void updater.dismissCompleted() }} footer={<Button onClick={() => { void updater.dismissCompleted() }}>{t('appUpdate.close')}</Button>} modalClassName="modal--standard modal-app-update"><div className="app-update-notes"><ReactMarkdown allowedElements={['p', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'strong', 'em', 'code', 'pre', 'blockquote', 'hr', 'br']} unwrapDisallowed>{state.completed.notes || t('appUpdate.noNotes')}</ReactMarkdown></div>{state.error === 'storage' && <p role="alert">{t('appUpdate.errors.storage')}</p>}</ActionDialog>, document.body)
}
export function AppUpdateControl() {
  const updater = useContext(UpdateContext)
  return updater ? <UpdateControl updater={updater} /> : null
}
function UpdateControl({ updater }: { updater: AppUpdater }) {
  const state = useSyncExternalStore(updater.subscribe, updater.getSnapshot, updater.getSnapshot)
  const { t } = useTranslation()
  if (['downloading', 'installing', 'restarting'].includes(state.phase)) {
    const percent = state.total ? Math.min(100, state.downloaded / state.total * 100) : null
    return <div className="home-update-progress" aria-live="polite"><div><span>{t(`appUpdate.${state.phase}`)}</span><span>{percent === null ? `${(state.downloaded / 1048576).toFixed(1)} MB` : `${percent.toFixed(1)}%`}</span></div><progress max={100} value={percent ?? undefined} /></div>
  }
  return <div className="home-update-actions"><Button className={state.update ? 'home-update-button' : ''} variant={state.update ? 'primary' : 'text'} disabled={state.phase === 'checking'} onClick={() => { void (state.update ? updater.install() : updater.check()) }}>{state.phase === 'checking' ? <span className="app-update-spinner" /> : state.update ? <><i className="home-update-icon" aria-hidden="true" />{t('appUpdate.update')}</> : t('appUpdate.check')}</Button>{state.error && !setupErrors.has(state.error) && <span className="home-update-error" role="alert">{t(`appUpdate.errors.${state.error}`, { defaultValue: t('appUpdate.errors.checkFailed') })}</span>}</div>
}
export function LatestAppVersion() {
  const updater = useContext(UpdateContext)
  return updater ? <LatestVersion updater={updater} /> : <span className="empty-value">-</span>
}
function LatestVersion({ updater }: { updater: AppUpdater }) {
  const state = useSyncExternalStore(updater.subscribe, updater.getSnapshot, updater.getSnapshot)
  const { t } = useTranslation()
  return <span>{state.update?.version ?? (state.phase === 'current' ? t('appUpdate.upToDate') : <span className="empty-value">-</span>)}</span>
}
