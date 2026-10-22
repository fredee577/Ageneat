import { FieldError } from '../../components/field-error'
import { useState } from 'react'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { ApiKeyRegistryEntry, CreateManualApiKeyRequest } from '../../../contracts/api-key-registry'
import type { AppError } from '../../../contracts/app-error'
import { Button } from '../../components/button'
import { Input } from '../../components/form-controls'
import { Modal } from '../../components/modal'

export function ApiKeyLibraryPage({ onCreateManualApiKey }: { onCreateManualApiKey: (request: CreateManualApiKeyRequest) => Promise<GatewayResult<ApiKeyRegistryEntry>> }) {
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

  return <section aria-label="Library" className="daily-page api-key-library-page">
    <div className="daily-page-content">
      <h1>Library</h1>
      <p>Your organized resources will appear here.</p>
      <section className="api-key-library-entry" aria-label="API keys">
        <div>
          <h2>API keys</h2>
          <p>Store an API key in your local Ageneat registry.</p>
        </div>
        <Button onClick={() => { setSaved(null); setAdding(true) }}>Add API key</Button>
      </section>
      {saved && <p className="api-key-library-page__saved">Saved {saved.displayName} · {saved.maskedValue}</p>}
    </div>
    {isAdding && <Modal
      className="api-key-entry-dialog"
      title="Add API key"
      titleId="add-api-key-title"
      footer={<><Button disabled={busy} onClick={close} variant="secondary">Cancel</Button><Button disabled={busy || !providerId.trim() || !value.trim()} form="add-api-key-form" type="submit">{busy ? 'Saving…' : 'Save key'}</Button></>}
    >
      <form id="add-api-key-form" onSubmit={submit}>
        <label>Provider<Input autoComplete="off" autoFocus onChange={(event) => setProviderId(event.target.value)} placeholder="DeepSeek" value={providerId} /></label>
        <label>API key<Input autoComplete="new-password" onChange={(event) => setValue(event.target.value)} type="password" value={value} /></label>
        <FieldError message={error ? "Could not save this API key. Check the input and local file access." : undefined} />
      </form>
    </Modal>}
  </section>
}
