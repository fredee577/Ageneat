import { notifyFieldError } from '../../components/field-validation'
import { validateResourceText } from '../../../domain/resource-text'
import { resourceTextError } from '../../resource-text-error'
import { EmptyValue } from '../../components/empty-value'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { InstructionServices } from '../../../application/library-instruction'
import { UnsavedChangesDialog } from '../../components/unsaved-changes-dialog'
import { ActionDialog } from '../../components/action-dialog'
import { CloseButton } from '../../components/close-button'
import { Button } from '../../components/button'
import { Input } from '../../components/form-controls'
import { InstructionEditor } from '../../components/instruction-editor'
import { Tag, TagAddButton } from '../../components/tag'
import { TagPicker } from '../../components/tag-picker'

export function NewInstructionDialog({ create, availableTags, onClose, onCreated, inspectMcp }: { inspectMcp?: InstructionServices['inspectMcp']; create: NonNullable<InstructionServices['create']>; availableTags: string[]; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation()
  const isMcp = Boolean(inspectMcp)
  const [inspection, setInspection] = useState<{ body: string; transport: string } | null>(null)
  const [configError, setConfigError] = useState('')
  const [textError, setTextError] = useState<string | null>(null)
  const lastTextError = useRef<unknown>(null)
  const [maximized, setMaximized] = useState(false)
  const manualName = useRef(false)
  const [name, setName] = useState(''), [note, setNote] = useState(''), [body, setBody] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [picker, setPicker] = useState(false), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [nameInvalid, setNameInvalid] = useState(false)
  const fields = useRef<HTMLDListElement>(null)
  const pending = useRef(false)
  useEffect(() => {
    if (!inspectMcp) return
    let active = true
    setInspection(null); setConfigError('')
    if (!body.trim()) return
    const timer = setTimeout(() => {
      void inspectMcp(body).then(result => {
        if (!active) return
        if (result.ok) {
          setInspection({ body, transport: result.value.transport })
          if (result.value.name && !manualName.current) { setName(result.value.name); setNameInvalid(false) }
        } else setConfigError(result.error.params.reason === 'multipleMcpEntries' ? 'libraryPage.mcpSingleEntry' : 'libraryPage.mcpInvalidConfig')
      }).catch(() => { if (active) setConfigError('libraryPage.mcpInvalidConfig') })
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [body, inspectMcp])
  const close = () => {
    if (pending.current) return
    if (name || note || body || tags.length) setConfirmClose(true)
    else onClose()
  }
  const submit = async () => {
    if (pending.current) return
    const validation = (isMcp ? null : validateResourceText('name', name)) ?? validateResourceText('note', note)
    setTextError(validation ? resourceTextError(validation, t) : null)
    if (validation && name.trim()) { notifyFieldError(fields.current?.querySelector<HTMLElement>(!isMcp && validateResourceText('name', name) ? '#new-instruction-name' : '#new-instruction-note')); return }
    if (!name.trim()) {
      setMaximized(false); setNameInvalid(true)
      const input = fields.current?.querySelector('input')
      notifyFieldError(input)
      return
    }
    if (isMcp && !body.trim()) { setConfigError('libraryPage.mcpInvalidConfig'); return }
    pending.current = true; setBusy(true); setFailed(false)
    try {
      const result = await create({ name, note, tags, body })
      if (result.ok) onCreated(result.value)
      else { lastTextError.current = result.error; setTextError(resourceTextError(result.error, t)); setFailed(true); if (isMcp) setConfigError(result.error.params.reason === 'resourceConflict' ? 'libraryPage.mcpNameConflict' : result.error.params.reason === 'multipleMcpEntries' ? 'libraryPage.mcpSingleEntry' : result.error.code === 'invalidRequest' ? 'libraryPage.mcpInvalidConfig' : '') }
    } catch (error) { lastTextError.current = error; setFailed(true) }
    finally { pending.current = false; setBusy(false) }
  }
  return <><ActionDialog className={`modal-resource-create${maximized ? ' is-editor-maximized' : ''}`} title={<>{t(isMcp ? 'libraryPage.addMcp' : 'libraryPage.newInstruction')}<CloseButton placement="dialog" disabled={busy} label={t('operationError.close')} onClick={close} /></>} busy={busy} onClose={close} closeOnBackdrop footer={null}>
    <dl onChangeCapture={() => setTextError(null)} ref={fields} className="modal-resource-create__fields" hidden={maximized}>
      <div><dt><label htmlFor="new-instruction-name">{t('libraryDetail.name')}<span className="modal-resource-create__required" aria-hidden="true">*</span></label></dt><dd className={isMcp ? "modal-resource-create__name-transport" : undefined}><Input density="compact" id="new-instruction-name" aria-required="true" aria-invalid={nameInvalid || Boolean(textError && !isMcp && validateResourceText('name', name)) || undefined} value={name} maxLength={isMcp ? 100 : undefined} disabled={busy} onChange={event => { manualName.current = true; setName(event.target.value); if (event.target.value.trim()) setNameInvalid(false); if (configError === 'libraryPage.mcpNameConflict') setConfigError('') }} />{isMcp && <span className="modal-resource-create__transport"><strong>Transport</strong><span className={inspection?.body === body ? undefined : 'is-placeholder'}>{inspection?.body === body ? inspection.transport : <EmptyValue />}</span></span>}</dd></div>
      <div><dt>{t('libraryDetail.tags')}</dt><dd className="library-skill-tags">{tags.map(tag => <Tag key={tag} label={tag} selected variant="outline" disabled={busy} removeLabel={t('libraryDetail.removeTag', { tag })} onRemove={() => setTags(current => current.filter(value => value !== tag))} />)}<TagAddButton label={t('libraryDetail.chooseTags')} disabled={busy} onClick={() => setPicker(true)} /></dd></div>
      <div><dt><label htmlFor="new-instruction-note">{t('libraryPage.note')}</label></dt><dd><Input density="compact" id="new-instruction-note" aria-invalid={Boolean(textError && validateResourceText('note', note))} placeholder="optional" value={note}  disabled={busy} onChange={event => setNote(event.target.value)} /></dd></div>
    </dl>
    {textError && <p className="modal-resource-create__error" role="alert">{textError}</p>}
    {configError && <p className="modal-resource-create__error" role="alert">{t(configError)}</p>}
    {failed && isMcp && !configError && !textError && <p className="modal-resource-create__error" role="alert">{t('libraryPage.createMcpFailed')}</p>}
    <InstructionEditor language={isMcp ? 'json' : 'markdown'} maximized={maximized} onToggleMaximize={() => setMaximized(value => !value)} body={body} onChange={setBody} busy={busy} onSave={() => void submit()} actions={<><Button variant="secondary" disabled={busy} onClick={close}>{t('skillCopy.cancel')}</Button><Button disabled={busy} onClick={() => void submit()}>{t(busy ? 'skillCopy.creating' : isMcp ? 'libraryPage.addMcpAction' : 'skillCopy.create')}</Button></>} />
    {picker && <TagPicker selectedTags={tags} availableTags={availableTags} onApply={setTags} onClose={() => setPicker(false)} />}
  </ActionDialog>{confirmClose && <UnsavedChangesDialog busy={busy} onKeepEditing={() => setConfirmClose(false)} onDiscard={onClose} />}</>
}
