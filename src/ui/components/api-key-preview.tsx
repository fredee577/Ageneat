import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ApiKeySummary } from '../../contracts/api-key-registry'
import type { ApiKeyImportServices } from '../../application/api-key-import'
import { apiProviders, findApiService } from '../../domain/providers/catalog'
import { apiProviderLogo } from '../features/agents/api-provider-logo'
import { ApiKeyValue } from './api-key-value'
import { ResourceTypeBadge } from './resource-type-badge'
import { ResourcePreviewPopover, ResourcePreviewLibraryButton } from './resource-preview-card'

export function ApiKeyPreview({ apiKey, readValue, children }: { apiKey: ApiKeySummary; readValue?: ApiKeyImportServices['readValue']; children?: ReactNode }) {
  return <ResourcePreviewPopover name={apiKey.displayName} resourceId={`apiKey/${apiKey.recordId}`} content={<ApiKeyPreviewCard key={apiKey.recordId} apiKey={apiKey} readValue={readValue} />}>{children}</ResourcePreviewPopover>
}

export function ApiKeyPreviewCard({ apiKey, readValue }: { apiKey: ApiKeySummary; readValue?: ApiKeyImportServices['readValue'] }) {
  const { t } = useTranslation()
  const provider = apiProviders.find(provider => provider.id === apiKey.providerId)
  const service = findApiService(apiKey.serviceId)
  return <>
    <header><ResourceTypeBadge kind="apiKey" /><strong>{apiKey.displayName}</strong><ResourcePreviewLibraryButton resourceId={`apiKey/${apiKey.recordId}`} /></header>
    <section className="resource-preview-card__information"><dl>
      <div><dt>Provider</dt><dd className="api-key-preview__provider"><img src={apiProviderLogo(apiKey.providerId)} alt="" />{provider?.name ?? apiKey.providerId}</dd></div>
      {service?.plan && <div><dt>{t('agentApi.plan')}</dt><dd>{t(`apiKeyImport.${service.plan}`)}</dd></div>}
      {service?.region && <div><dt>{t('agentApi.region')}</dt><dd>{t(`apiKeyImport.${service.region}`)}</dd></div>}
      {apiKey.note && <div><dt>Note</dt><dd>{apiKey.note}</dd></div>}
      <div><dt>API key</dt><dd><ApiKeyValue key={apiKey.recordId} maskedValue={apiKey.maskedValue} value={null} loadValue={readValue ? async () => {
        const result = await readValue(apiKey.recordId)
        if (!result.ok) throw new Error('unavailable')
        return result.value
      } : undefined} /></dd></div>
    </dl></section>
  </>
}
