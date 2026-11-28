import { validateResourceText } from '../../domain/resource-text'
import { resourceTextError } from '../resource-text-error'
import { IconButton } from './icon-button'
import { useRef, useState } from 'react'
import { Input } from './form-controls'
import { useTranslation } from 'react-i18next'

const editIcon = new URL('../../../asset/square-pen.svg', import.meta.url).href

export function EditableDetailField({ label, editLabel, value, editValue = value, required, update, onSaved, className }: {
  className?: string; label: string; editLabel: string; value: string; editValue?: string; required?: boolean;
  update?: (value: string) => Promise<import('../../application/ports/native-gateway').GatewayResult<string>>;
  onSaved?: (value: string) => void;
}) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(editValue)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const lastError = useRef<unknown>(null)
  const pending = useRef(false)
  const saveNote = async () => {
    if (!update || pending.current) return
    const validation = validateResourceText(required ? 'name' : 'note', draft)
    if (validation) { lastError.current = validation; setFailure(resourceTextError(validation, t)); return }
    pending.current = true
    setSaving(true)
    setFailure(null)
    try {
      const result = await update(draft)
      if (result.ok) { onSaved?.(result.value); setEditing(false) }
      else { lastError.current = result.error; setFailure(resourceTextError(result.error, t)) }
    } catch (error) { lastError.current = error }
    finally { pending.current = false; setSaving(false) }
  }
  return <div className={className}><dt>{label}</dt><dd className="editable-detail-field">{editing && <form noValidate className="editable-detail-field__form" onSubmit={event => { event.preventDefault(); void saveNote() }}>
        <Input density="compact" autoFocus aria-label={label} value={draft} disabled={saving} onChange={event => { setDraft(event.target.value); setFailure(null) }} onKeyDown={event => { if (event.key === 'Escape' && !saving) { event.preventDefault(); setEditing(false) } if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault() }} />
        <button className="editable-detail-field__confirm" type="submit" disabled={saving} aria-label={t('apiKeyImport.saveNote')} title={t('apiKeyImport.saveNote')}><span aria-hidden="true" /></button>
        <button className="editable-detail-field__cancel" type="button" disabled={saving} onClick={() => setEditing(false)} aria-label={t('apiKeyImport.cancelNote')} title={t('apiKeyImport.cancelNote')}><span aria-hidden="true" /></button>
        {failure && <span role="alert">{failure}</span>}
      </form>}<span aria-hidden={editing || undefined} className={`editable-detail-field__content${editing ? ' is-editing' : ''}`}>{value && <span>{value}</span>}{update && <IconButton className="overview-icon overview-instruction-edit" iconSrc={editIcon} tabIndex={editing ? -1 : undefined} label={editLabel} onClick={() => { setDraft(editValue); setFailure(null); setEditing(true) }} />}</span></dd></div>
}
