import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { ApiKeyImportServices } from '../../../application/api-key-import'
import type { ApiKeyCreated, ApiModel } from '../../../contracts/api-key-registry'
import { apiProviders, apiServices, selectApiService, type ApiServicePreset } from '../../../domain/providers/catalog'
import { ActionDialog } from '../../components/action-dialog'
import { CloseButton } from '../../components/close-button'
import { Button } from '../../components/button'
import { Input } from '../../components/form-controls'
import { ApiKeyValue } from '../../components/api-key-value'
import { DottedDivider } from '../../components/dotted-divider'
import { FieldError } from '../../components/field-error'
import { openExternalUrl } from '../../open-external-url'

const logos: Record<string, string> = {
  kimi: new URL('../../../../asset/provider-logo/kimi.svg', import.meta.url).href,
  deepseek: new URL('../../../../asset/provider-logo/deepseek.svg', import.meta.url).href,
}
const providerIcon = new URL('../../../../asset/cpu-ai.svg', import.meta.url).href
const externalLinkIcon = new URL('../../../../asset/arrow-up-right.svg', import.meta.url).href
const initialName = (providerName: string) => `${providerName}-01`

export function ApiKeyDialog({ services, onClose, onSaved }: { services: ApiKeyImportServices; onClose: () => void; onSaved: (result: ApiKeyCreated) => void }) {
  const { t } = useTranslation()
  const [service, setService] = useState(apiServices[0])
  const provider = apiProviders.find(item => item.id === service.providerId)!
  const options = apiServices.filter(item => item.providerId === provider.id)
  const plans = [...new Set(options.map(item => item.plan))]
  const regions = [...new Set(options.filter(item => item.plan === service.plan).map(item => item.region))]
  const [name, setName] = useState(initialName(provider.name))
  const [requiredErrors, setRequiredErrors] = useState({ name: false, value: false })
  const [nameEdited, setNameEdited] = useState(false)
  const [note, setNote] = useState('')
  const [value, setValue] = useState('')
  const [duplicateKey, setDuplicateKey] = useState<string | null>(null)
  const duplicateErrorId = useId()
  useEffect(() => {
    let active = true
    if (nameEdited || !services.suggestName) return
    void services.suggestName(provider.id).then(result => {
      if (active && result.ok) setName(result.value)
    }).catch(() => {})
    return () => { active = false }
  }, [provider.id, nameEdited, services])
  useEffect(() => {
    let active = true
    setDuplicateKey(null)
    if (!value.trim() || !services.keyExists) return
    const timer = setTimeout(() => {
      void services.keyExists!(value).then(result => {
        if (active && result.ok && result.value) setDuplicateKey(value)
      }).catch(() => {})
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [value, services])
  const [models, setModels] = useState<ApiModel[] | null>(null)
  const [fetching, setFetching] = useState(false)
  const [saving, setSaving] = useState(false)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [fetchDiagnostic, setFetchDiagnostic] = useState<string | null>(null)
  const [saveError, setSaveError] = useState(false)
  const [linkError, setLinkError] = useState(false)
  const generation = useRef(0)
  const saveLock = useRef(false)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false; generation.current++ } }, [])
  const invalidate = () => { generation.current++; setModels(null); setFetching(false); setFetchError(null); setFetchDiagnostic(null) }
  const changeService = (next: ApiServicePreset) => {
    invalidate(); setRequiredErrors({ name: false, value: false }); setService(next); setSaveError(false); setValue(''); setLinkError(false)
    if (!nameEdited) setName(initialName(apiProviders.find(item => item.id === next.providerId)!.name))
  }
  const openLink = async (url: string) => {
    const opened = await openExternalUrl(url, services.openUrl)
    if (alive.current) setLinkError(!opened)
  }
  const fetchModels = async () => {
    if (!value.trim() || fetching || saving) return
    const token = ++generation.current
    setFetching(true); setFetchError(null); setFetchDiagnostic(null); setModels(null)
    try {
      const result = await services.fetchModels({ serviceId: service.id, value })
      // 忽略更换凭据或关闭弹窗后的旧响应。 / Ignore stale responses after credentials change or the dialog closes.
      if (!alive.current || token !== generation.current) return
      if (result.ok) setModels(result.value)
      else {
        setFetchError(String(result.error.params.reason ?? 'network'))
        if (import.meta.env.DEV) setFetchDiagnostic(result.error.diagnostic ?? null)
      }
    } catch { if (alive.current && token === generation.current) setFetchError('network') }
    finally { if (alive.current && token === generation.current) setFetching(false) }
  }
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saveLock.current) return
    const errors = { name: !name.trim(), value: !value.trim() }
    setRequiredErrors(errors)
    if (errors.name || errors.value) {
      const input = event.currentTarget.querySelector<HTMLInputElement>(errors.name ? '#api-key-name' : '#api-key-secret')
      input?.focus()
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) input?.animate([
        { boxShadow: '0 0 0 0 transparent' },
        { boxShadow: '0 0 0 3px color-mix(in srgb, var(--danger) 30%, transparent)' },
        { boxShadow: '0 0 0 0 transparent' },
      ], { duration: 450, iterations: 2 })
      return
    }
    saveLock.current = true; setSaving(true); setSaveError(false)
    try {
      const result = await services.save({ providerId: provider.id, serviceId: service.id, displayName: name, note, value })
      if (!alive.current) return
      if (!result.ok) { setSaveError(true); return }
      onSaved(result.value); onClose()
    } catch { if (alive.current) setSaveError(true) }
    finally { saveLock.current = false; if (alive.current) setSaving(false) }
  }
  const knownReasons = ['unauthorized', 'forbidden', 'rateLimited', 'timeout', 'network', 'unsupported', 'server', 'invalidResponse']

  return createPortal(<ActionDialog closeOnBackdrop className="api-key-dialog" title={<>{t('apiKeyImport.title')}<CloseButton placement="dialog" label={t('apiKeyImport.close')} disabled={saving} onClick={onClose} /></>} footer={null} onClose={onClose} busy={saving}>
    <div className="api-key-dialog__layout">
      <aside className="api-key-dialog__providers" aria-label={t('apiKeyImport.chooseProvider')}>
        <h3><img src={providerIcon} alt="" />{t('apiKeyImport.chooseProvider')}</h3>
        {apiProviders.map(item => <button type="button" key={item.id} disabled={saving} aria-pressed={item.id === provider.id} onClick={() => { if (item.id !== provider.id) changeService(selectApiService(item.id)) }}><img src={logos[item.id]} alt="" />{item.name}</button>)}
      </aside>
      <form className="api-key-dialog__details" onSubmit={submit}>
        <div className="api-key-dialog__scroll" data-custom-scrollbar tabIndex={0} role="region" aria-label={t('apiKeyImport.title')}>
        <div className="api-key-dialog__scroll-content">
        <fieldset disabled={saving}>
          <header className="api-key-dialog__brand"><div><img src={logos[provider.id]} alt="" /><h3>{provider.name}</h3></div><button type="button" onClick={() => void openLink(provider.websiteUrl)}>{new URL(provider.websiteUrl).hostname}</button></header>
          <DottedDivider />
          <div className="api-key-dialog__service">
            {plans.length > 1 && <div className="api-key-dialog__row"><span>{t('apiKeyImport.plan')}</span><div className="api-key-dialog__options" role="group" aria-label={t('apiKeyImport.plan')}>{plans.map(plan => <button type="button" key={plan} aria-pressed={service.plan === plan} onClick={() => { if (plan !== service.plan) changeService(selectApiService(provider.id, plan, service.region)) }}>{t(`apiKeyImport.${plan}`)}</button>)}</div></div>}
            {regions.length > 1 && <div className="api-key-dialog__row"><span>{t('apiKeyImport.region')}</span><div className="api-key-dialog__options" role="group" aria-label={t('apiKeyImport.region')}>{regions.map(region => region && <button type="button" key={region} aria-pressed={service.region === region} onClick={() => { if (region !== service.region) changeService(selectApiService(provider.id, service.plan, region)) }}>{t(`apiKeyImport.${region}`)}</button>)}</div></div>}
            <div className="api-key-dialog__row"><span>{t('apiKeyImport.platform')}</span><button className="api-key-dialog__link" type="button" onClick={() => void openLink(service.platformUrl)} title={service.platformUrl}>{new URL(service.platformUrl).hostname}<img className="api-key-dialog__external-icon" src={externalLinkIcon} alt="" /></button></div>
            {linkError && <p role="alert" className="api-key-dialog__error">{t('apiKeyImport.linkFailed')}</p>}
          </div>
          <DottedDivider />
          <div className="api-key-dialog__capabilities"><div className="api-key-dialog__row"><span>{t('apiKeyImport.capabilities')}</span><div>{service.capabilities.map(capability => <span key={capability}>{t(`apiKeyImport.capability.${capability}`)}</span>)}</div></div></div>
          <DottedDivider />
          <div className="api-key-dialog__fields">
            <div className="api-key-dialog__names"><label><span>{t('apiKeyImport.name')}<span className="api-key-dialog__required" aria-hidden="true">*</span></span><Input id="api-key-name" aria-required="true" aria-invalid={requiredErrors.name || undefined} density="compact" value={name} maxLength={128} onChange={event => { setName(event.target.value); setNameEdited(true); if (event.target.value.trim()) setRequiredErrors(current => ({ ...current, name: false })) }} /></label><label>{t('apiKeyImport.note')}<Input density="compact" placeholder="optional" value={note} maxLength={2000} onChange={event => setNote(event.target.value)} /></label></div>
            <label htmlFor="api-key-secret">API key<span className="api-key-dialog__required" aria-hidden="true">*</span></label>
            <div className="api-key-dialog__secret-row"><div className="api-key-dialog__secret"><ApiKeyValue key={service.id} value={value} inputProps={{ density: 'compact', id: 'api-key-secret', maxLength: 8192, placeholder: t('apiKeyImport.keyPlaceholder'), 'aria-describedby': duplicateErrorId, 'aria-required': true, 'aria-invalid': requiredErrors.value || duplicateKey === value }} onValueChange={next => { invalidate(); setValue(next); setSaveError(false); if (next.trim()) setRequiredErrors(current => ({ ...current, value: false })) }} /></div><Button variant="secondary" disabled={!value.trim() || fetching || saving} onClick={() => void fetchModels()}>{fetching && <span className="api-key-dialog__spinner" aria-hidden="true" />}{t(fetching ? 'apiKeyImport.fetching' : 'apiKeyImport.fetchModels')}</Button></div>
            <FieldError id={duplicateErrorId} message={duplicateKey === value ? t('apiKeyImport.duplicateKey') : undefined} />
            <div className="api-key-dialog__model-result" aria-live="polite">
              {fetchError && <p className="api-key-dialog__error">{t(`apiKeyImport.errors.${knownReasons.includes(fetchError) ? fetchError : 'network'}`)} {t('apiKeyImport.canSave')}</p>}
              {import.meta.env.DEV && fetchDiagnostic && <p className="api-key-dialog__diagnostic">{fetchDiagnostic}</p>}
              {models && (models.length ? <ul>{models.map(model => <li key={model.id} title={model.id}>{model.name}{model.name !== model.id && <small> · {model.id}</small>}</li>)}</ul> : <p>{t('apiKeyImport.noModels')}</p>)}
            </div>
          </div>
        </fieldset>
        </div>
        </div>
        {saveError && <p role="alert" className="api-key-dialog__error">{t('apiKeyImport.saveFailed')}</p>}
        <footer><Button type="submit" disabled={saving}>{t(saving ? 'apiKeyImport.saving' : 'apiKeyImport.title')}</Button></footer>
      </form>
    </div>
  </ActionDialog>, document.body)
}
