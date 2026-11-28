import { copyText } from './copy-text'
import { StatusToast, useStatusToast } from './status-toast'
import { lazy, Suspense, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { estimateTokensFromBytes } from '../../domain/token-estimate'
import { formatNumber } from '../formatters/locale'
const copyIcon = new URL('../../../asset/copy.svg', import.meta.url).href
const maximizeIcon = new URL('../../../asset/maximize-2.svg', import.meta.url).href
const minimizeIcon = new URL('../../../asset/minimize-2.svg', import.meta.url).href
const CodeEditor = lazy(() => import('./code-editor'))
export function InstructionEditor({ showCopy = false, body, onChange, onSave, busy = false, dirty = false, readOnly = false, language = 'markdown', autoFocus = false, maximized = false, onToggleMaximize, actions, lineWrapping = true }: { showCopy?: boolean; lineWrapping?: boolean; actions?: ReactNode; maximized?: boolean; onToggleMaximize?: () => void; body: string; onChange: (body: string) => void; onSave: () => void; busy?: boolean; dirty?: boolean; readOnly?: boolean; language?: 'markdown' | 'json'; autoFocus?: boolean }) {
  const { t, i18n } = useTranslation()
  const { notification, showToast, dismissToast } = useStatusToast()
  const copy = async () => {
    try { await copyText(body); showToast(t('libraryDetail.copiedEditor'), 'success') }
    catch { showToast(t('libraryDetail.copyEditorFailed'), 'error') }
  }
  return <div className="instruction-editor">{(showCopy || onToggleMaximize) && <div className="instruction-editor__toolbar">{showCopy && <button type="button" aria-label={t('libraryDetail.copyEditor')} title={t('libraryDetail.copyEditor')} disabled={!body} onClick={() => void copy()}><img src={copyIcon} alt="" /></button>}{onToggleMaximize && <button type="button" aria-label={t(maximized ? 'libraryDetail.restoreEditor' : 'libraryDetail.maximizeEditor')} title={t(maximized ? 'libraryDetail.restoreEditor' : 'libraryDetail.maximizeEditor')} aria-pressed={maximized} onClick={onToggleMaximize}><img src={maximized ? minimizeIcon : maximizeIcon} alt="" /></button>}</div>}<Suspense fallback={<p>{t('libraryDetail.loadingEditor')}</p>}><CodeEditor lineWrapping={lineWrapping} autoFocus={autoFocus} language={language} value={body} onChange={onChange} disabled={busy || readOnly} /></Suspense>{!readOnly && <footer>{language !== 'json' && <span className="instruction-editor__tokens"><span className="instruction-editor__token-count">≈ {formatNumber(estimateTokensFromBytes(new TextEncoder().encode(body).length), i18n.language)}</span>{'\u00a0\u00a0\u00a0'}<small>{t('libraryDetail.tokens')}</small></span>}<span role="status">{busy ? t('libraryDetail.saving') : dirty ? t('libraryDetail.unsavedChanges') : ''}</span>{actions ?? <button type="button" disabled={busy || !dirty} onClick={onSave}>{t('libraryDetail.save')}</button>}</footer>}<StatusToast notification={notification} onDismiss={dismissToast} /></div>
}
