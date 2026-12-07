import { HoverInfo } from '../../components/hover-info'
import ban from '../../../../asset/ban.svg?raw'
import { ModelSlots } from '../../components/model-slots'
import { resolveModelInfo } from '../../../application/model-info'
import { ApiKeyPreview } from '../../components/api-key-preview'
import { EmptyValue } from '../../components/empty-value'
import bookmark from '../../../../asset/bookmark.svg?raw'
import { orderPinnedResources } from '../../../application/library-browser'
import { useAgentApiChangeConfirmation } from './agent-api-change-confirmation'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { AgentApiSettingsServices } from '../../../application/agent-api-settings'
import type { ApiKeyImportServices } from '../../../application/api-key-import'
import type { AgentApiSettings, AgentApiSlot } from '../../../contracts/agent-api-settings'
import type { ApiKeySummary, ApiModel } from '../../../contracts/api-key-registry'
import { apiProviders, findApiService } from '../../../domain/providers/catalog'
import { apiProviderLogo } from './api-provider-logo'
import { ActionDialog } from '../../components/action-dialog'
import { CloseButton } from '../../components/close-button'
import { Button } from '../../components/button'
import { Input, Select, Radio } from '../../components/form-controls'
import { DottedDivider } from '../../components/dotted-divider'
import { ApiKeyValue } from '../../components/api-key-value'
import { ExternalDomainLink } from '../../components/external-domain-link'
import { ApiKeyDialog } from '../api-key/api-key-dialog'
import { openExternalUrl } from '../../open-external-url'

export function AgentApiDialog({ agentId, agent, services, apiKeyImport, projectPath, settings, keys, slot, onClose, onSaved, onReload }: {
  projectPath?: string; agentId: string; agent: { name: string; logo: string }; services: AgentApiSettingsServices; apiKeyImport?: ApiKeyImportServices; settings: AgentApiSettings; keys: ApiKeySummary[]; slot?: AgentApiSlot;
  onClose: () => void; onSaved: (state: AgentApiSettings, notice?: string) => void; onReload: () => Promise<void>
}) {
  const { t } = useTranslation()
  const confirmation = useAgentApiChangeConfirmation()
  const setup = services.setup(agentId)!
  const [adaptationMode, setAdaptationMode] = useState<'official' | 'custom'>(slot?.request.adaptationMode ?? 'custom')
  const [catalogStatus, setCatalogStatus] = useState<import('../../../contracts/api-configuration').NativeModelCatalogResult | null>(null)
  const [pins, setPins] = useState<string[]>([])
  useEffect(() => {
    let active = true
    void services.loadPins().then(result => { if (active && result.ok) setPins(result.value.pinnedResourceIds) }).catch(() => {})
    return () => { active = false }
  }, [services])
  const [selectedId, setSelectedId] = useState(slot?.request.resourceId ?? '')
  const [model, setModel] = useState(slot?.request.model ?? '')
  const [catalogModels, setCatalogModels] = useState<string[]>(slot ? [slot.request.model, ...(slot.request.catalogModels ?? []).filter(id => id !== slot.request.model)] : [])
  const [roles, setRoles] = useState<Record<string, string>>(slot?.request.roles ?? {})
  const [names, setNames] = useState<Record<string, string>>(slot?.displayNames ?? {})
  const [models, setModels] = useState<ApiModel[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [fetching, setFetching] = useState(false)
  const [error, setError] = useState('')
  const [fetchError, setFetchError] = useState('')
  const [fetchSuccess, setFetchSuccess] = useState(false)
  useEffect(() => {
    if (!fetchSuccess) return
    const dismiss = () => setFetchSuccess(false)
    document.addEventListener('click', dismiss, true)
    return () => document.removeEventListener('click', dismiss, true)
  }, [fetchSuccess])
  const [add, setAdd] = useState(false)
  const generation = useRef(0)
  const selected = keys.find(key => `apiKey/${key.recordId}` === selectedId)
  const service = selected && findApiService(selected.serviceId)
  const supportsModelCatalog = Boolean(setup.supportsModelCatalog && selected && setup.services[selected.serviceId]?.supportsModelCatalog !== false)
  const supportsAdaptationMode = Object.values(setup.services).some(preset => preset.officialCatalog)
  const officialAvailable = Boolean(selected && setup.services[selected.serviceId]?.officialCatalog)
  const officialMode = supportsAdaptationMode && officialAvailable && adaptationMode === 'official'
  const provider = service && apiProviders.find(p => p.id === service.providerId)
  useEffect(() => () => { generation.current++ }, [])
  const close = () => { if (!busy) onClose() }
  const selectKey = (key: ApiKeySummary) => {
    generation.current++; setFetching(false); setFetchSuccess(false); setModels(null); setFetchError(''); setError('')
    const preset = setup.services[key.serviceId]
    setAdaptationMode(preset.officialCatalog ? 'official' : 'custom'); setCatalogStatus(null)
    setSelectedId(`apiKey/${key.recordId}`); setModel(preset.defaultModel); setRoles({ ...preset.roles }); setNames({}); setCatalogModels(preset.catalogModels ?? [])
  }
  const fetchModels = async () => {
    if (!selected) return
    const current = ++generation.current; setFetching(true); setFetchError(''); setFetchSuccess(false)
    try {
      const result = await services.fetchModels(selected)
      if (current !== generation.current) return
      if (result.ok) {
        const fetched = [...new Map(result.value.map(m => [m.id, m])).values()]
        setModels(fetched); setFetchSuccess(true)
        // Fetch 仅更新候选项，不覆盖用户配置。 / Fetch refreshes choices without replacing selections.
      } else { setFetchError(t('agentApi.fetchFailed')) }
    } catch { if (current === generation.current) { setFetchError(t('agentApi.fetchFailed')) } }
    finally { if (current === generation.current) setFetching(false) }
  }
  const apply = async () => {
    if (!selected || busy || (supportsModelCatalog && fetching)) return
    setBusy(true); setError(''); setCatalogStatus(null)
    confirmation.start(officialMode ? t('agentApi.progressDownloading') : '')
    let status: import('../../../contracts/api-configuration').NativeModelCatalogResult | undefined
    try {
      const result = await services.apply(agentId, settings.revision, { agentId, scope: projectPath ? 'project' : 'user', projectPath, resourceId: selectedId, serviceId: selected.serviceId, ...(supportsAdaptationMode ? { adaptationMode: officialMode ? 'official' : 'custom' } as const : {}), modelDetails: models ?? undefined, previousInlineModels: slot?.request.inlineModels, model: setup.modelSelection === 'roleMapping' ? roles.sonnet || Object.values(roles)[0] : model, roles, ...(supportsModelCatalog ? { catalogModels: [model, ...catalogModels.slice(1)].filter(Boolean) } : {}) }, slot?.id, names, confirmation.confirm, value => { status = value; setCatalogStatus(value); confirmation.report(t(value.failure ? 'agentApi.progressManual' : 'agentApi.progressDownloaded'), value.failure ? 'error' : 'success') }, confirmation.showPreview)
      if (result.ok) { if (result.value) { confirmation.complete(); onSaved(result.value, status?.failure ? t(status.source === 'cache' ? 'agentApi.catalogCacheSaved' : 'agentApi.catalogFallbackSaved') : undefined) } }
      else { await confirmation.finish(t('agentApi.applyFailed') + (status?.failure ? ` ${t('agentApi.progressManual')}` : ''), 'error'); setError(t(status?.source === 'missing' && result.error.code === 'invalidRequest' ? 'agentApi.catalogIncomplete' : 'agentApi.applyFailed')); await onReload() }
    } catch { await confirmation.finish(t('agentApi.applyFailed') + (status?.failure ? ` ${t('agentApi.progressManual')}` : ''), 'error'); setError(t('agentApi.applyFailed')) }
    finally { setBusy(false) }
  }
  const modelSelect = (label: string, value: string, onChange: (v: string) => void) => {
    if (service && !service.modelsUrl) return <Input density="compact" aria-label={label} value={value} maxLength={256} placeholder="Model ID" disabled={busy} onChange={event => onChange(event.target.value)} />
    const options = [{ value: '', label: '—' }, ...(models ?? []).map(m => ({ value: m.id, label: m.id }))]
    for (const id of setup.services[selected!.serviceId].catalogModels ?? []) { if (!options.some(option => option.value === id)) options.push({ value: id, label: id }) }
    if (!options.some(m => m.value === value) && value) options.unshift({ value, label: value })
    return <div><Select label={label} value={value} onChange={onChange} options={options} disabled={busy || fetching} />{models && value && !models.some(m => m.id === value) && <small className="modal-agent-api-config__hint">{t('agentApi.modelMissing')}</small>}</div>
  }
  const officialOption = <label><Radio name="model-adaptation" checked={officialMode} disabled={busy || !officialAvailable} onChange={() => setAdaptationMode('official')} />{t('agentApi.officialAdaptation')}</label>
  return createPortal(<>
    <ActionDialog className="modal-api-form modal-agent-api-config" title={<>{t('agentApi.title')}<CloseButton placement="dialog" label={t('apiKeyImport.close')} onClick={close} disabled={busy} /></>} footer={null} onClose={close} closeOnBackdrop busy={busy} initialFocus="container">
      <div className="modal-api-form__layout">
        <aside className="modal-api-form__providers" data-custom-scrollbar><h3>{t('agentApi.choose')}<button type="button" disabled={busy || !apiKeyImport} onClick={() => setAdd(true)}>+ {t('agentApi.add')}</button></h3>
          {orderPinnedResources(keys.map(key => ({ id: `apiKey/${key.recordId}`, key })), pins).map(item => item.key).filter(key => !settings.archivedIds.includes(`apiKey/${key.recordId}`) || `apiKey/${key.recordId}` === slot?.request.resourceId).map(key => {
            const id = `apiKey/${key.recordId}`
            const protocolUnsupported = !services.eligible(agentId, key)
            const unavailable = !services.eligible(agentId, key, projectPath) || settings.slots.some(s => s.id !== slot?.id && s.request.resourceId === id)
            return <button key={key.recordId} type="button" disabled={busy} aria-disabled={busy || unavailable} aria-pressed={id === selectedId} onClick={() => { if (!unavailable && !busy) selectKey(key) }}><img src={apiProviderLogo(key.providerId)} alt="" /><span><ApiKeyPreview apiKey={key} readValue={apiKeyImport?.readValue} /></span>{protocolUnsupported && <HoverInfo fitViewport content={t('agentApi.protocolUnsupported')}><span className="modal-agent-api-config__unsupported" role="img" aria-label={t('agentApi.protocolUnsupported')}><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: ban }} /></span></HoverInfo>}{pins.includes(id) && <span className="bookmark-button is-pinned modal-agent-api-config__pin" title={t('agentApi.pinned')} aria-label={t('agentApi.pinned')}><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: bookmark }} /></span>}</button>
          })}
        </aside>
        <form className="modal-api-form__details" onSubmit={event => { event.preventDefault(); void apply() }}>
          <div className="modal-api-form__scroll" data-custom-scrollbar><div className="modal-api-form__scroll-content">
          {selected && service && provider ? <>
            <div className="modal-agent-api-config__brand"><div><img src={apiProviderLogo(provider.id)} alt="" /><span>{provider.name}</span></div><span aria-hidden="true">› › › › › › › › › ›</span><div><img src={agent.logo} alt="" /><span>{agent.name}</span></div></div>
            <DottedDivider />
            <dl className="modal-agent-api-config__facts"><dt>{t('agentApi.plan')}</dt><dd>{t(`apiKeyImport.${service.plan}`)}</dd><dt>{t('agentApi.region')}</dt><dd>{service.region ? t(`apiKeyImport.${service.region}`) : <EmptyValue />}</dd><dt>API Platform</dt><dd><ExternalDomainLink url={service.platformUrl} onOpen={url => void openExternalUrl(url)} /></dd></dl>
            <DottedDivider />
            <dl className="modal-agent-api-config__facts"><dt>{t('agentApi.name')}</dt><dd>{selected.displayName}</dd><dt>Note</dt><dd>{selected.note}</dd><dt>API key</dt><dd><ApiKeyValue key={selected.recordId} maskedValue={selected.maskedValue} value={null} loadValue={async () => { const result = await apiKeyImport?.readValue?.(selected.recordId); if (!result?.ok) throw new Error('unavailable'); return result.value }} /></dd></dl>
            <DottedDivider />
            {supportsAdaptationMode && <div className="modal-agent-api-config__adaptation" role="radiogroup" aria-label={t('agentApi.adaptationMode')}>
              <span>{t('agentApi.adaptationMode')}</span>
              {officialAvailable ? officialOption : <HoverInfo content={t(`agentApi.${setup.services[selected.serviceId].officialUnavailableReason ?? 'officialUnavailable'}`)}>{officialOption}</HoverInfo>}
              <label><Radio name="model-adaptation" checked={!officialMode} disabled={busy} onChange={() => setAdaptationMode('custom')} />{t('agentApi.customAdaptation')}</label>
            </div>}
            {officialMode ? <div className="modal-agent-api-config__official-description"><p>{t('agentApi.officialDescription')}</p><p>{t('agentApi.officialRetry')} <code>pi update --models</code></p></div> : <>
            <div className="modal-agent-api-config__models-heading"><span>{fetchSuccess ? <span className="modal-agent-api-config__fetch-success" role="status">✓ {t('agentApi.fetchSuccess')}</span> : t('agentApi.models')}</span>{service.modelsUrl && <Button type="button" variant="secondary" className="api-key-fetch-models" disabled={busy || fetching} onClick={() => void fetchModels()}><span className="api-key-fetch-models__icon" aria-hidden="true" />{t(fetching ? 'agentApi.fetching' : 'agentApi.fetch')}</Button>}</div>
            {fetchError && <p className="modal-api-form__error" role="status">{fetchError}</p>}
            {setup.modelSelection !== 'roleMapping' && <ModelSlots
              values={[model, ...catalogModels.slice(1)]}
              choices={[...new Set([...(models ?? []).map(item => item.id), ...(setup.services[selected.serviceId].catalogModels ?? []), model, ...catalogModels])].filter(Boolean).map(id => ({ id, available: models === null || models.some(item => item.id === id),
                effortLevels: resolveModelInfo(selected.providerId, id, models?.find(item => item.id === id)?.metadata, selected.serviceId).metadata.effortLevels,
              }))}
              fetched={models !== null} disabled={busy || fetching} count={setup.maxModelSlots ?? 5}
              onChange={(index, value) => {
                const next = Array.from({ length: setup.maxModelSlots ?? 5 }, (_, i) => i === 0 ? model : catalogModels[i] ?? '')
                next[index] = value
                if (index === 0) setModel(value)
                setCatalogModels(next)
              }} />}
            {Object.keys(roles).length > 0 && <div className="modal-agent-api-config__mapping"><span>{t('agentApi.for')}</span><span>{t('agentApi.displayName')}</span><span>{t('agentApi.requestedModel')}</span>{Object.entries(roles).map(([role, value]) => <div className="modal-agent-api-config__mapping-row" key={role}><label>{role[0].toUpperCase() + role.slice(1)}</label>{setup.displayNameRoles.includes(role) ? <Input density="compact" aria-label={`${role} ${t('agentApi.displayName')}`} value={names[role] ?? services.defaultDisplayName(agentId, selected.serviceId, value)} disabled={busy} placeholder="-" onChange={e => setNames(current => ({ ...current, [role]: e.target.value }))} /> : <span />}{modelSelect(role, value, v => { setRoles(current => ({ ...current, [role]: v })); if (names[role] === services.defaultDisplayName(agentId, selected.serviceId, value)) setNames(current => { const next = { ...current }; delete next[role]; return next }) })}</div>)}</div>}
            </>}
            {catalogStatus?.failure && <p className="modal-api-form__error" role="status">{t(`agentApi.catalogFailure.${catalogStatus.failure}`)} · {t(catalogStatus.source === 'cache' ? 'agentApi.catalogUseCache' : 'agentApi.catalogUseFallback')}</p>}
          </> : <p className="modal-agent-api-config__empty">{t('agentApi.choose')}</p>}
          {error && <p className="modal-api-form__error" role="alert">{error}</p>}
          </div></div>
          <footer><Button type="submit" disabled={busy || !selected || (!officialMode && setup.modelSelection !== 'roleMapping' && !model) || fetching || Object.values(roles).some(v => !v)}>{t(busy ? 'agentApi.applying' : 'agentApi.apply')}</Button></footer>
        </form>
      </div>
    </ActionDialog>
    {confirmation.dialog}
    {add && apiKeyImport && <ApiKeyDialog services={apiKeyImport} onClose={() => setAdd(false)} onSaved={() => { setAdd(false); void onReload() }} />}
  </>, document.body)
}
