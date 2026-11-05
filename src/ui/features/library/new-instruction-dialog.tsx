import { useRef, useState } from 'react'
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

export function NewInstructionDialog({ create, availableTags, onClose, onCreated }: { create: NonNullable<InstructionServices['create']>; availableTags: string[]; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState(''), [note, setNote] = useState(''), [body, setBody] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [picker, setPicker] = useState(false), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [nameInvalid, setNameInvalid] = useState(false)
  const fields = useRef<HTMLDListElement>(null)
  const pending = useRef(false)
  const close = () => {
    if (pending.current) return
    if (name || note || body || tags.length) setConfirmClose(true)
    else onClose()
  }
  const submit = async () => {
    if (pending.current) return
    if (!name.trim()) {
      setNameInvalid(true)
      const input = fields.current?.querySelector('input')
      input?.focus()
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) input?.animate([
        { boxShadow: '0 0 0 0 transparent' },
        { boxShadow: '0 0 0 3px color-mix(in srgb, var(--danger) 30%, transparent)' },
        { boxShadow: '0 0 0 0 transparent' },
      ], { duration: 450, iterations: 2 })
      return
    }
    pending.current = true; setBusy(true); setFailed(false)
    try {
      const result = await create({ name, description: note, tags, body })
      if (result.ok) onCreated(result.value)
      else setFailed(true)
    } catch { setFailed(true) }
    finally { pending.current = false; setBusy(false) }
  }
  return <><ActionDialog className="new-instruction-dialog" title={<>{t('libraryPage.newInstruction')}<CloseButton placement="dialog" disabled={busy} label={t('operationError.close')} onClick={close} /></>} busy={busy} onClose={close} footer={null}>
    <dl ref={fields} className="new-instruction-dialog__fields">
      <div><dt><label htmlFor="new-instruction-name">{t('libraryDetail.name')}<span className="new-instruction-dialog__required" aria-hidden="true">*</span></label></dt><dd><Input density="compact" id="new-instruction-name" aria-required="true" aria-invalid={nameInvalid || undefined} value={name} maxLength={100} disabled={busy} onChange={event => { setName(event.target.value); if (event.target.value.trim()) setNameInvalid(false) }} /></dd></div>
      <div><dt>{t('libraryDetail.tags')}</dt><dd className="library-skill-tags">{tags.map(tag => <Tag key={tag} label={tag} selected variant="outline" disabled={busy} removeLabel={t('libraryDetail.removeTag', { tag })} onRemove={() => setTags(current => current.filter(value => value !== tag))} />)}<TagAddButton label={t('libraryDetail.chooseTags')} disabled={busy} onClick={() => setPicker(true)} /></dd></div>
      <div><dt><label htmlFor="new-instruction-note">{t('libraryPage.note')}</label></dt><dd><Input density="compact" id="new-instruction-note" placeholder="optional" value={note} maxLength={2000} disabled={busy} onChange={event => setNote(event.target.value)} /></dd></div>
    </dl>
    {failed && <p className="new-instruction-dialog__error" role="alert">{t('libraryPage.createInstructionFailed')}</p>}
    <InstructionEditor body={body} onChange={setBody} busy={busy} onSave={() => void submit()} actions={<><Button variant="secondary" disabled={busy} onClick={close}>{t('skillCopy.cancel')}</Button><Button disabled={busy} onClick={() => void submit()}>{t(busy ? 'skillCopy.creating' : 'skillCopy.create')}</Button></>} />
    {picker && <TagPicker selectedTags={tags} availableTags={availableTags} onApply={setTags} onClose={() => setPicker(false)} />}
  </ActionDialog>{confirmClose && <UnsavedChangesDialog busy={busy} onKeepEditing={() => setConfirmClose(false)} onDiscard={onClose} />}</>
}
