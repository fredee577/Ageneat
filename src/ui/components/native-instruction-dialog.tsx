import { EditableDetailField } from './editable-detail-field'
import { formatPath } from '../format-path'
import { CloseButton } from './close-button'
import { createContext, useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NativeInstructionServices } from '../../application/native-instruction'
import type { NativeInstructionTarget } from '../../contracts/instruction-overview'
import type { InstructionDocument } from '../../contracts/library-instruction'
import type { AppError } from '../../contracts/app-error'
import { ActionDialog } from './action-dialog'
import { InstructionEditor } from './instruction-editor'
import { EditorSavedContext, UnsavedChangesDialog } from './unsaved-changes-dialog'
import { Button } from './button'
export const NativeInstructionContext = createContext<NativeInstructionServices | null>(null)
export function NativeInstructionDialog({ target, onClose, onSaved, editorServices, title, language = 'markdown' }: { editorServices?: NativeInstructionServices; title?: string; language?: 'markdown' | 'json'; target: NativeInstructionTarget; onClose: () => void; onSaved: (body: string, filePath?: string) => void }) {
  const contextServices = useContext(NativeInstructionContext)!
  const services = editorServices ?? contextServices
  const { t } = useTranslation()
  const notifySaved = useContext(EditorSavedContext)
  const [document, setDocument] = useState<InstructionDocument | null>(null)
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [renamedPath, setRenamedPath] = useState<string | null>(null)
  const currentTarget = renamedPath ? { ...target, filePath: renamedPath } : target
  const name = currentTarget.filePath.split(/[\\/]/).at(-1)!
  const rename = async (value: string) => {
    if (!document || busy || !services.rename) return { ok: false as const, error: { code: 'preconditionFailed' as const, params: {} } }
    setBusy(true)
    try {
      const result = await services.rename(currentTarget, value, document.checksum)
      if (!result.ok) return result
      setRenamedPath(result.value)
      onSaved(document.body, result.value)
      return { ok: true as const, value: result.value.split(/[\\/]/).at(-1)! }
    } finally { setBusy(false) }
  }
  const dirty = document !== null && body !== document.body
  useEffect(() => { let active = true; setFailed(false); void services.read(currentTarget).then(result => { if (!active) return; if (result.ok) { setDocument(result.value); setBody(result.value.body) } else { setFailed(true); setError(result.error) } }); return () => { active = false } }, [services, target, attempt])
  const close = () => { if (!busy) { if (dirty) setConfirm(true); else onClose() } }
  const save = async (closeAfter = false) => {
    if (!document || busy) return
    setBusy(true)
    try {
      const result = await services.save({ ...currentTarget, body, expectedChecksum: document.checksum })
      if (result.ok) { setDocument(result.value); setBody(result.value.body); setConfirm(false); onSaved(result.value.body, currentTarget.filePath); notifySaved(); if (closeAfter) onClose() }
      else { setConfirm(false); setError(result.error) }
    } catch { setConfirm(false); setError({ code: 'operationFailed', params: {} }) }
    finally { setBusy(false) }
  }
  return <><ActionDialog className="modal-native-instruction" initialFocus="container" title={<span className="modal-native-instruction__header">{services.canRename?.(currentTarget) ? <dl className="modal-native-instruction__name"><EditableDetailField label={t('instructionFiles.fileName')} editLabel={t('instructionFiles.rename')} value={name} editValue={name.replace(/\.md$/iu, '')} required update={document && !busy ? rename : undefined} /></dl> : <span>{title ?? name}</span>}<button type="button" className="modal-native-instruction__path" title={t('libraryDetail.revealInFinder')} onClick={() => void services.reveal(currentTarget).then(result => { if (!result.ok) setError(result.error) })}>{formatPath(currentTarget.filePath)}</button><CloseButton placement="dialog" label={t('operationError.close')} disabled={busy} onClick={close} /></span>} footer={null} onClose={close} closeOnBackdrop busy={busy}>
    {document ? <InstructionEditor language={language} autoFocus body={body} onChange={setBody} dirty={dirty} busy={busy} onSave={() => void save()} /> : <p role="status">{failed ? <button type="button" onClick={() => setAttempt(value => value + 1)}>{t('libraryDetail.retry')}</button> : t('libraryDetail.loading')}</p>}
  </ActionDialog>{confirm && <UnsavedChangesDialog busy={busy} onKeepEditing={() => setConfirm(false)} onDiscard={onClose} onSave={() => void save(true)} />}{error && <ActionDialog title={t('operationError.title')} onClose={() => setError(null)} footer={<Button onClick={() => setError(null)}>{t('operationError.close')}</Button>}><p>{t(`errors.${error.code}`)}</p>{typeof error.params.path === 'string' && <code>{formatPath(error.params.path)}</code>}</ActionDialog>}</>
}
