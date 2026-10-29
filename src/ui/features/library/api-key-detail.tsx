import { IconButton } from '../../components/icon-button'
import { useRef, useState } from 'react'
import { Input } from '../../components/form-controls'
import type { ApiKeyImportServices } from '../../../application/api-key-import'
import { useTranslation } from 'react-i18next'
import type { ApiKeySummary } from '../../../contracts/api-key-registry'
import { apiProviders, findApiService } from '../../../domain/providers/catalog'
import { ApiKeyValue } from '../../components/api-key-value'
import { DottedDivider } from '../../components/dotted-divider'

const editIcon = new URL('../../../../asset/square-pen.svg', import.meta.url).href

export const providerLogos: Record<string, string> = {
  kimi: new URL('../../../../asset/provider-logo/kimi.svg', import.meta.url).href,
  deepseek: new URL('../../../../asset/provider-logo/deepseek.svg', import.meta.url).href,
}

export function ApiKeyDetail({ entry, readValue, updateNote, onNoteSaved, updateName, onNameSaved }: { updateName?: ApiKeyImportServices['updateName']; onNameSaved?: (name: string) => void; updateNote?: ApiKeyImportServices['updateNote']; onNoteSaved?: (note: string) => void; entry: ApiKeySummary; readValue?: (recordId: string) => Promise<import('../../../application/ports/native-gateway').GatewayResult<string>> }) {
  const { t } = useTranslation()
  const provider = apiProviders.find(item => item.id === entry.providerId)
  const service = findApiService(entry.serviceId)
  return <div className="library-api-key-detail">
    <header className="library-api-key-detail__brand">
      {providerLogos[entry.providerId] && <img src={providerLogos[entry.providerId]} alt="" />}
      <h2>{provider?.name ?? entry.providerId}</h2>
    </header>
    <DottedDivider />
    <dl className="library-api-key-detail__fields">
      <EditableDetailField label={t('apiKeyImport.name')} editLabel={t('apiKeyImport.editName')} errorLabel={t('apiKeyImport.nameFailed')} value={entry.displayName} maxLength={128} required update={updateName ? value => updateName(entry.recordId, value) : undefined} onSaved={onNameSaved} />
      <div><dt>{t('apiKeyLibrary.apiKey')}</dt><dd><ApiKeyValue maskedValue={entry.maskedValue} value={null} loadValue={readValue ? async () => { const result = await readValue(entry.recordId); if (!result.ok) throw new Error('read failed'); return result.value } : undefined} /></dd></div>
      <div><dt>{t('apiKeyImport.plan')}</dt><dd>{service ? t(`apiKeyImport.${service.plan}`) : '—'}</dd></div>
      {service?.region && <div><dt>{t('apiKeyImport.region')}</dt><dd>{t(`apiKeyImport.${service.region}`)}</dd></div>}
      <div><dt>{t('apiKeyImport.platform')}</dt><dd>{service?.platformUrl ?? '—'}</dd></div>
      <EditableDetailField label={t('apiKeyImport.note')} editLabel={t('apiKeyImport.editNote')} errorLabel={t('apiKeyImport.noteFailed')} value={entry.note} maxLength={2000} update={updateNote ? value => updateNote(entry.recordId, value) : undefined} onSaved={onNoteSaved} />
    </dl>
    <DottedDivider />
    <section><h3>{t('apiKeyImport.capabilities')}</h3>
      <div className="library-api-key-detail__capabilities">{service?.capabilities.map(capability => <span key={capability}>{t(`apiKeyImport.capability.${capability}`)}</span>) ?? '—'}</div>
      <p className="library-api-key-detail__hint">{t('apiKeyImport.capabilityHint')}</p>
    </section>
    <DottedDivider />
    <section><h3>{t('apiKeyLibrary.usage')}</h3>
      {entry.usages.length ? <ul className="library-api-key-detail__usages">{entry.usages.map((usage, index) => <li key={`${usage.sourcePath}-${usage.envVar}-${index}`}><span>{usage.agentId}</span><span>{t(usage.scope === 'project' ? 'apiKeyLibrary.projectScope' : 'apiKeyLibrary.userScope')}</span><code>{usage.sourcePath}</code></li>)}</ul> : <p className="library-api-key-detail__hint">{t('apiKeyLibrary.noUsage')}</p>}
    </section>
  </div>
}

function EditableDetailField({ label, editLabel, errorLabel, value, maxLength, required, update, onSaved }: {
  label: string; editLabel: string; errorLabel: string; value: string; maxLength: number; required?: boolean;
  update?: (value: string) => Promise<import('../../../application/ports/native-gateway').GatewayResult<string>>;
  onSaved?: (value: string) => void;
}) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const pending = useRef(false)
  const saveNote = async () => {
    if (!update || pending.current) return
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
  return <div><dt>{label}</dt><dd className="library-api-key-detail__note">{editing ? <form className="library-api-key-detail__note-form" onSubmit={event => { event.preventDefault(); void saveNote() }}>
        <Input density="compact" autoFocus aria-label={label} value={draft} maxLength={maxLength} required={required} disabled={saving} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && !saving) { event.preventDefault(); setEditing(false) } if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault() }} />
        <button type="submit" disabled={saving}>{t(saving ? 'apiKeyImport.saving' : 'apiKeyImport.saveNote')}</button>
        <button type="button" disabled={saving} onClick={() => setEditing(false)}>{t('apiKeyImport.cancelNote')}</button>
        {failed && <span role="alert">{errorLabel}</span>}
      </form> : <span className="library-api-key-detail__note-content">{value && <span>{value}</span>}{update && <IconButton className="overview-instruction-edit" iconSrc={editIcon} label={editLabel} onClick={() => { setDraft(value); setFailed(false); setEditing(true) }} />}</span>}</dd></div>
}
