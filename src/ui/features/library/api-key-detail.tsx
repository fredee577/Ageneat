import { useState } from 'react'
import { ExternalDomainLink } from '../../components/external-domain-link'
import { openExternalUrl } from '../../open-external-url'
import { EditableDetailField } from '../../components/editable-detail-field'
import type { ApiKeyImportServices } from '../../../application/api-key-import'
import { useTranslation } from 'react-i18next'
import type { ApiKeySummary } from '../../../contracts/api-key-registry'
import { apiProviders, findApiService } from '../../../domain/providers/catalog'
import { ApiKeyValue } from '../../components/api-key-value'
import { DottedDivider } from '../../components/dotted-divider'


export const providerLogos: Record<string, string> = {
  kimi: new URL('../../../../asset/provider-logo/kimi.svg', import.meta.url).href,
  deepseek: new URL('../../../../asset/provider-logo/deepseek.svg', import.meta.url).href,
}

export function ApiKeyDetail({ entry, readValue, updateNote, onNoteSaved, updateName, onNameSaved }: { updateName?: ApiKeyImportServices['updateName']; onNameSaved?: (name: string) => void; updateNote?: ApiKeyImportServices['updateNote']; onNoteSaved?: (note: string) => void; entry: ApiKeySummary; readValue?: (recordId: string) => Promise<import('../../../application/ports/native-gateway').GatewayResult<string>> }) {
  const { t } = useTranslation()
  const [linkError, setLinkError] = useState(false)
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
      <div><dt>{t('apiKeyImport.plan')}</dt><dd>{service ? t(`apiKeyImport.${service.plan}`) : '—'}</dd></div>
      {service?.region && <div><dt>{t('apiKeyImport.region')}</dt><dd>{t(`apiKeyImport.${service.region}`)}</dd></div>}
      <div><dt>{t('apiKeyImport.platform')}</dt><dd>{service ? <ExternalDomainLink url={service.platformUrl} onOpen={url => void openLink(url)} /> : '—'}</dd></div>
      <EditableDetailField label={t('apiKeyImport.note')} editLabel={t('apiKeyImport.editNote')} errorLabel={t('apiKeyImport.noteFailed')} value={entry.note} maxLength={2000} update={updateNote ? value => updateNote(entry.recordId, value) : undefined} onSaved={onNoteSaved} />
    </dl>
    {linkError && <p role="alert">{t('apiKeyImport.linkFailed')}</p>}
    <DottedDivider />
    <section><h3>{t('apiKeyImport.capabilities')}</h3>
      <div className="library-api-key-detail__capabilities">{service?.capabilities.map(capability => <span key={capability}>{t(`apiKeyImport.capability.${capability}`)}</span>) ?? '—'}</div>
    </section>
    <DottedDivider />
    <section><h3>{t('apiKeyLibrary.usage')}</h3>
      {entry.usages.length ? <ul className="library-api-key-detail__usages">{entry.usages.map((usage, index) => <li key={`${usage.sourcePath}-${usage.envVar}-${index}`}><span>{usage.agentId}</span><span>{t(usage.scope === 'project' ? 'apiKeyLibrary.projectScope' : 'apiKeyLibrary.userScope')}</span><code>{usage.sourcePath}</code></li>)}</ul> : <p className="library-api-key-detail__hint">{t('apiKeyLibrary.noUsage')}</p>}
    </section>
  </div>
}
