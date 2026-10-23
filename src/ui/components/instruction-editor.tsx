import { lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import { estimateTokensFromBytes } from '../../domain/token-estimate'
import { formatNumber } from '../formatters/locale'
const CodeEditor = lazy(() => import('./code-editor'))
export function InstructionEditor({ body, onChange, onSave, busy = false, dirty = false, readOnly = false, language = 'markdown', autoFocus = false }: { body: string; onChange: (body: string) => void; onSave: () => void; busy?: boolean; dirty?: boolean; readOnly?: boolean; language?: 'markdown' | 'json'; autoFocus?: boolean }) {
  const { t, i18n } = useTranslation()
  return <div className="instruction-editor"><Suspense fallback={<p>{t('libraryDetail.loadingEditor')}</p>}><CodeEditor autoFocus={autoFocus} language={language} value={body} onChange={onChange} disabled={busy || readOnly} /></Suspense>{!readOnly && <footer><span className="instruction-editor__tokens"><span className="instruction-editor__token-count">≈ {formatNumber(estimateTokensFromBytes(new TextEncoder().encode(body).length), i18n.language)}</span>{'\u00a0\u00a0\u00a0'}<small>{t('libraryDetail.tokens')}</small></span><span role="status">{busy ? t('libraryDetail.saving') : dirty ? t('libraryDetail.unsavedChanges') : ''}</span><button type="button" disabled={busy || !dirty} onClick={onSave}>{t('libraryDetail.save')}</button></footer>}</div>
}
