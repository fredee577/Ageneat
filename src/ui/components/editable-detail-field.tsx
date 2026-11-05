import { IconButton } from './icon-button'
import { useRef, useState } from 'react'
import { Input } from './form-controls'
import { useTranslation } from 'react-i18next'

const editIcon = new URL('../../../asset/square-pen.svg', import.meta.url).href

export function EditableDetailField({ label, editLabel, errorLabel, value, maxLength, required, update, onSaved, className }: {
  className?: string; label: string; editLabel: string; errorLabel: string; value: string; maxLength: number; required?: boolean;
  update?: (value: string) => Promise<import('../../application/ports/native-gateway').GatewayResult<string>>;
  onSaved?: (value: string) => void;
}) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const pending = useRef(false)
  const saveNote = async () => {
    if (!update || pending.current || required && !draft.trim()) return
    pending.current = true
    setSaving(true)
    setFailed(false)
    try {
      const result = await update(draft)
      if (result.ok) { onSaved?.(result.value); setEditing(false) }
      else setFailed(true)
    } catch { setFailed(true) }
    finally { pending.current = false; setSaving(false) }
  }
  return <div className={className}><dt>{label}</dt><dd className="editable-detail-field">{editing && <form className="editable-detail-field__form" onSubmit={event => { event.preventDefault(); void saveNote() }}>
        <Input density="compact" autoFocus aria-label={label} value={draft} maxLength={maxLength} required={required} disabled={saving} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && !saving) { event.preventDefault(); setEditing(false) } if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault() }} />
        <button className="editable-detail-field__confirm" type="submit" disabled={saving || required && !draft.trim()} aria-label={t('apiKeyImport.saveNote')} title={t('apiKeyImport.saveNote')}><span aria-hidden="true" /></button>
        <button className="editable-detail-field__cancel" type="button" disabled={saving} onClick={() => setEditing(false)} aria-label={t('apiKeyImport.cancelNote')} title={t('apiKeyImport.cancelNote')}><span aria-hidden="true" /></button>
        {failed && <span role="alert">{errorLabel}</span>}
      </form>}<span aria-hidden={editing || undefined} className={`editable-detail-field__content${editing ? ' is-editing' : ''}`}>{value && <span>{value}</span>}{update && <IconButton className="overview-instruction-edit" iconSrc={editIcon} tabIndex={editing ? -1 : undefined} label={editLabel} onClick={() => { setDraft(value); setFailed(false); setEditing(true) }} />}</span></dd></div>
}
