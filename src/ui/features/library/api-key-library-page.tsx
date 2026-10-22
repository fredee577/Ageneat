import { FieldError } from '../../components/field-error'
import { useState } from 'react'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { ApiKeyRegistryEntry, CreateManualApiKeyRequest } from '../../../contracts/api-key-registry'
import type { AppError } from '../../../contracts/app-error'
import { Button } from '../../components/button'
import { Input } from '../../components/form-controls'
import { Modal } from '../../components/modal'
import { useTranslation } from 'react-i18next'

export function ApiKeyLibraryPage({ onCreateManualApiKey }: { onCreateManualApiKey: (request: CreateManualApiKeyRequest) => Promise<GatewayResult<ApiKeyRegistryEntry>> }) {
  const { t } = useTranslation()
  const [isAdding, setAdding] = useState(false)
  const [providerId, setProviderId] = useState('')
  const [value, setValue] = useState('')
  const [saved, setSaved] = useState<ApiKeyRegistryEntry | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [busy, setBusy] = useState(false)

  const close = () => {
    if (busy) return
    setAdding(false)
    setValue('')
    setError(null)
  }
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    const result = await onCreateManualApiKey({ providerId, value })
    setBusy(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setSaved(result.value)
    close()
    setProviderId('')
  }

  return <section aria-label={t('apiKeyLibrary.library')} className="daily-page api-key-library-page">
    <div className="daily-page-content">
      <h1>{t('apiKeyLibrary.library')}</h1>
      <p>{t('apiKeyLibrary.description')}</p>
      <section className="api-key-library-entry" aria-label={t('apiKeyLibrary.apiKeys')}>
        <div>
          <h2>{t('apiKeyLibrary.apiKeys')}</h2>
          <p>{t('apiKeyLibrary.entryDescription')}</p>
        </div>
        <Button onClick={() => { setSaved(null); setAdding(true) }}>{t('apiKeyLibrary.add')}</Button>
      </section>
      {saved && <p className="api-key-library-page__saved">{t('apiKeyLibrary.saved', { name: saved.displayName, value: saved.maskedValue })}</p>}
    </div>
    {isAdding && <Modal
      className="api-key-entry-dialog"
      title={t('apiKeyLibrary.add')}
      titleId="add-api-key-title"
      footer={<><Button disabled={busy} onClick={close} variant="secondary">{t('apiKeyLibrary.cancel')}</Button><Button disabled={busy || !providerId.trim() || !value.trim()} form="add-api-key-form" type="submit">{busy ? t('apiKeyLibrary.saving') : t('apiKeyLibrary.save')}</Button></>}
    >
      <form id="add-api-key-form" onSubmit={submit}>
        <label>{t('apiKeyLibrary.provider')}<Input autoComplete="off" autoFocus onChange={(event) => setProviderId(event.target.value)} placeholder="DeepSeek" value={providerId} /></label>
        <label>{t('apiKeyLibrary.apiKey')}<Input autoComplete="new-password" onChange={(event) => setValue(event.target.value)} type="password" value={value} /></label>
        <FieldError message={error ? t('apiKeyLibrary.saveFailed') : undefined} />
      </form>
    </Modal>}
  </section>
}
