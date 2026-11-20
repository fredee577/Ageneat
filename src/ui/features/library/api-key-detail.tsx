import { EmptyValue } from '../../components/empty-value'
import { ModelList } from '../api-key/model-list'
import { useEffect, useRef, useState } from 'react'
import { ExternalDomainLink } from '../../components/external-domain-link'
import { openExternalUrl } from '../../open-external-url'
import { EditableDetailField } from '../../components/editable-detail-field'
import type { ApiKeyImportServices } from '../../../application/api-key-import'
import { useTranslation } from 'react-i18next'
import type { ApiKeySummary } from '../../../contracts/api-key-registry'
import { apiProviders, findApiService } from '../../../domain/providers/catalog'
import { ApiKeyValue } from '../../components/api-key-value'
import { Button } from '../../components/button'
import type { ApiModel } from '../../../contracts/api-key-registry'
import { DottedDivider } from '../../components/dotted-divider'


export const providerLogos: Record<string, string> = {
  kimi: new URL('../../../../asset/provider-logo/kimi.svg', import.meta.url).href,
  deepseek: new URL('../../../../asset/provider-logo/deepseek.svg', import.meta.url).href,
}

export function ApiKeyDetail({ entry, fetchModels, readValue, updateNote, onNoteSaved, updateName, onNameSaved }: { fetchModels?: ApiKeyImportServices['fetchModels']; updateName?: ApiKeyImportServices['updateName']; onNameSaved?: (name: string) => void; updateNote?: ApiKeyImportServices['updateNote']; onNoteSaved?: (note: string) => void; entry: ApiKeySummary; readValue?: (recordId: string) => Promise<import('../../../application/ports/native-gateway').GatewayResult<string>> }) {
  const { t } = useTranslation()
  const [linkError, setLinkError] = useState(false)
  const [models, setModels] = useState<ApiModel[] | null>(null)
  const [fetching, setFetching] = useState(false)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const loadModels = async () => {
    if (!readValue || !fetchModels || fetching) return
    setFetching(true); setFetchError(null)
    try {
      const secret = await readValue(entry.recordId)
      if (!alive.current) return
      if (!secret.ok) { setFetchError('network'); return }
      const result = await fetchModels({ serviceId: entry.serviceId, value: secret.value })
      if (!alive.current) return
      if (result.ok) setModels(result.value)
      else {
        const reason = String(result.error.params.reason ?? 'network')
        setFetchError(['unauthorized', 'forbidden', 'rateLimited', 'timeout', 'network', 'unsupported', 'server', 'invalidResponse'].includes(reason) ? reason : 'network')
      }
    } catch { if (alive.current) setFetchError('network') }
    finally { if (alive.current) setFetching(false) }
  }
  const openLink = async (url: string) => setLinkError(!await openExternalUrl(url))
  const provider = apiProviders.find(item => item.id === entry.providerId)
  const service = findApiService(entry.serviceId)
  return <div className="library-api-key-detail">
    <header className="api-provider-brand">
      <div>
      {providerLogos[entry.providerId] && <img src={providerLogos[entry.providerId]} alt="" />}
      <h2>{provider?.name ?? entry.providerId}</h2>
      </div>
      {provider && <ExternalDomainLink url={provider.websiteUrl} onOpen={url => void openLink(url)} />}
    </header>
    <DottedDivider />
    <dl className="library-detail-fields library-api-key-detail__fields">
      <EditableDetailField label={t('apiKeyImport.name')} editLabel={t('apiKeyImport.editName')} errorLabel={t('apiKeyImport.nameFailed')} value={entry.displayName} maxLength={128} required update={updateName ? value => updateName(entry.recordId, value) : undefined} onSaved={onNameSaved} />
      <div><dt>{t('apiKeyLibrary.apiKey')}</dt><dd><ApiKeyValue maskedValue={entry.maskedValue} value={null} loadValue={readValue ? async () => { const result = await readValue(entry.recordId); if (!result.ok) throw new Error('read failed'); return result.value } : undefined} /></dd></div>
      <div><dt>{t('apiKeyImport.plan')}</dt><dd>{service ? t(`apiKeyImport.${service.plan}`) : <EmptyValue />}</dd></div>
      {service?.region && <div><dt>{t('apiKeyImport.region')}</dt><dd>{t(`apiKeyImport.${service.region}`)}</dd></div>}
      <div><dt>{t('apiKeyImport.platform')}</dt><dd>{service ? <ExternalDomainLink url={service.platformUrl} onOpen={url => void openLink(url)} /> : <EmptyValue />}</dd></div>
      <EditableDetailField label={t('apiKeyImport.note')} editLabel={t('apiKeyImport.editNote')} errorLabel={t('apiKeyImport.noteFailed')} value={entry.note} maxLength={2000} update={updateNote ? value => updateNote(entry.recordId, value) : undefined} onSaved={onNoteSaved} />
    </dl>
    {linkError && <p role="alert">{t('apiKeyImport.linkFailed')}</p>}
    <DottedDivider />
    <section>
      <div className="library-api-key-detail__models-heading">
        <h3>{t('apiKeyLibrary.modelList')}</h3>
        <Button className="api-key-fetch-models" variant="secondary" disabled={!readValue || !fetchModels || fetching} onClick={() => void loadModels()}>{fetching ? <span className="modal-api-form__spinner" aria-hidden="true" /> : <span className="api-key-fetch-models__icon" aria-hidden="true" />}{t(fetching ? 'apiKeyImport.fetching' : 'apiKeyImport.fetchModels')}</Button>
      </div>
      <div className="modal-api-form__model-result" aria-live="polite">
        {fetchError && <p role="alert" className="modal-api-form__error">{t(`apiKeyImport.errors.${fetchError}`)}</p>}
        {models && (models.length ? <ModelList models={models} serviceId={entry.serviceId} /> : <p>{t('apiKeyImport.noModels')}</p>)}
      </div>
    </section>
  </div>
}
