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
import { Checkbox, Input, Select } from '../../components/form-controls'
import { DottedDivider } from '../../components/dotted-divider'
import { ApiKeyValue } from '../../components/api-key-value'
import { ExternalDomainLink } from '../../components/external-domain-link'
import { ApiKeyDialog } from '../api-key/api-key-dialog'
import { openExternalUrl } from '../../open-external-url'

export function AgentApiDialog({ agentId, agent, services, apiKeyImport, projectPath, settings, keys, slot, onClose, onSaved, onReload }: {
  projectPath?: string; agentId: string; agent: { name: string; logo: string }; services: AgentApiSettingsServices; apiKeyImport?: ApiKeyImportServices; settings: AgentApiSettings; keys: ApiKeySummary[]; slot?: AgentApiSlot;
  onClose: () => void; onSaved: (state: AgentApiSettings) => void; onReload: () => Promise<void>
}) {
  const { t } = useTranslation()
  const confirmation = useAgentApiChangeConfirmation()
  const setup = services.setup(agentId)!
  const [pins, setPins] = useState<string[]>([])
  useEffect(() => {
    let active = true
    void services.loadPins().then(result => { if (active && result.ok) setPins(result.value.pinnedResourceIds) }).catch(() => {})
    return () => { active = false }
  }, [services])
  const [selectedId, setSelectedId] = useState(slot?.request.resourceId ?? '')
  const [model, setModel] = useState(slot?.request.model ?? '')
  const [catalogModels, setCatalogModels] = useState<string[]>(slot?.request.catalogModels ?? [])
  const [roles, setRoles] = useState<Record<string, string>>(slot?.request.roles ?? {})
  const [names, setNames] = useState<Record<string, string>>(slot?.displayNames ?? {})
  const [models, setModels] = useState<ApiModel[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [fetching, setFetching] = useState(false)
  const [error, setError] = useState('')
  const [fetchError, setFetchError] = useState('')
  const [add, setAdd] = useState(false)
  const generation = useRef(0)
  const selected = keys.find(key => `apiKey/${key.recordId}` === selectedId)
  const service = selected && findApiService(selected.serviceId)
  const supportsModelCatalog = Boolean(setup.supportsModelCatalog && selected && setup.services[selected.serviceId]?.supportsModelCatalog !== false)
  const provider = service && apiProviders.find(p => p.id === service.providerId)
  useEffect(() => () => { generation.current++ }, [])
  const close = () => { if (!busy) onClose() }
  const selectKey = (key: ApiKeySummary) => {
    generation.current++; setFetching(false); setModels(null); setFetchError(''); setError('')
    const preset = setup.services[key.serviceId]
    setSelectedId(`apiKey/${key.recordId}`); setModel(preset.defaultModel); setRoles({ ...preset.roles }); setNames({}); setCatalogModels(preset.catalogModels ?? [])
  }
  const fetchModels = async () => {
    if (!selected) return
    const current = ++generation.current; setFetching(true); setFetchError('')
    try {
      const result = await services.fetchModels(selected)
      if (current !== generation.current) return
      if (result.ok) {
        const fetched = [...new Map(result.value.map(m => [m.id, m])).values()]
        setModels(fetched)
        if (!supportsModelCatalog) {
          // 未声明默认模型时由用户选择，避免误选多模态专用模型。 / Require selection when no default is declared; do not guess a model's purpose.
          setModel(value => fetched.some(item => item.id === value) ? value : setup.supportsDefaultModel === false ? fetched[0]?.id ?? '' : '')
          setRoles(currentRoles => Object.fromEntries(Object.entries(currentRoles).map(([role, value]) => [role,
            fetched.some(item => item.id === value) ? value : fetched.find(item => item.metadata?.line === role)?.id ?? fetched[0]?.id ?? '',
          ])))
        }
        if (supportsModelCatalog) {
          const allowed = services.catalogOptions(agentId, selected).filter(option => fetched.some(item => item.id === option.id)).map(option => option.id)
          const nextModel = allowed.includes(model) ? model : allowed[0] ?? ''
          setModel(nextModel)
          setCatalogModels(current => [...new Set([...current.filter(id => allowed.includes(id)), ...(nextModel ? [nextModel] : [])])])
        }
      } else { setModels(null); setFetchError(t('agentApi.fetchFailed')) }
    } catch { if (current === generation.current) { setModels(null); setFetchError(t('agentApi.fetchFailed')) } }
    finally { if (current === generation.current) setFetching(false) }
  }
  const apply = async () => {
    if (!selected || busy || (supportsModelCatalog && fetching)) return
    setBusy(true); setError('')
    try {
      const result = await services.apply(agentId, settings.revision, { agentId, scope: projectPath ? 'project' : 'user', projectPath, resourceId: selectedId, serviceId: selected.serviceId, model: setup.supportsDefaultModel === false ? roles.sonnet || Object.values(roles)[0] : model, roles, ...(supportsModelCatalog ? { catalogModels } : {}) }, slot?.id, names, confirmation.confirm)
      if (result.ok) { if (result.value) onSaved(result.value) }
      else { setError(t('agentApi.applyFailed')); await onReload() }
    } catch { setError(t('agentApi.applyFailed')) }
    finally { setBusy(false) }
  }
  const modelSelect = (label: string, value: string, onChange: (v: string) => void) => {
    if (service && !service.modelsUrl) return <Input density="compact" aria-label={label} value={value} maxLength={256} placeholder="Model ID" disabled={busy} onChange={event => onChange(event.target.value)} />
    const options = (models ?? []).filter(m => !supportsModelCatalog || setup.services[selected!.serviceId].catalogModels?.includes(m.id)).map(m => ({ value: m.id, label: m.id }))
    if (!options.some(m => m.value === value) && value) options.unshift({ value, label: value })
    return <div><Select label={label} value={value} onChange={onChange} options={options} disabled={busy || fetching || models === null} />{models && value && !models.some(m => m.id === value) && <small className="modal-agent-api-config__hint">{t('agentApi.modelMissing')}</small>}</div>
  }
  return createPortal(<>
    <ActionDialog className="modal-api-form modal-agent-api-config" title={<>{t('agentApi.title')}<CloseButton placement="dialog" label={t('apiKeyImport.close')} onClick={close} disabled={busy} /></>} footer={null} onClose={close} closeOnBackdrop busy={busy} initialFocus="container">
      <div className="modal-api-form__layout">
        <aside className="modal-api-form__providers" data-custom-scrollbar><h3>{t('agentApi.choose')}<button type="button" disabled={busy || !apiKeyImport} onClick={() => setAdd(true)}>+ {t('agentApi.add')}</button></h3>
          {orderPinnedResources(keys.map(key => ({ id: `apiKey/${key.recordId}`, key })), pins).map(item => item.key).filter(key => !settings.archivedIds.includes(`apiKey/${key.recordId}`) || `apiKey/${key.recordId}` === slot?.request.resourceId).map(key => {
            const id = `apiKey/${key.recordId}`
            const unavailable = !services.eligible(agentId, key, projectPath) || settings.slots.some(s => s.id !== slot?.id && s.request.resourceId === id)
            return <button key={key.recordId} type="button" disabled={busy || unavailable} aria-pressed={id === selectedId} onClick={() => selectKey(key)}><img src={apiProviderLogo(key.providerId)} alt="" /><span><ApiKeyPreview apiKey={key} readValue={apiKeyImport?.readValue} /></span>{pins.includes(id) && <span className="bookmark-button is-pinned modal-agent-api-config__pin" title={t('agentApi.pinned')} aria-label={t('agentApi.pinned')}><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: bookmark }} /></span>}</button>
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
            <div className="modal-agent-api-config__models-heading"><span>{t('agentApi.models')}</span>{service.modelsUrl && <Button type="button" variant="secondary" className="api-key-fetch-models" disabled={busy || fetching} onClick={() => void fetchModels()}><span className="api-key-fetch-models__icon" aria-hidden="true" />{t(fetching ? 'agentApi.fetching' : 'agentApi.fetch')}</Button>}</div>
            {fetchError && <p className="modal-api-form__error" role="status">{fetchError}</p>}
            {setup.supportsDefaultModel !== false && <div className="modal-agent-api-config__default"><label>{t('agentApi.defaultModel')}</label>{modelSelect(t('agentApi.defaultModel'), model, value => { setModel(value); if (supportsModelCatalog) setCatalogModels(current => [...new Set([...current, value])]) })}</div>}
            {supportsModelCatalog && <div className="modal-agent-api-config__switchable"><label>{t('agentApi.switchable')}</label><div>{services.catalogOptions(agentId, selected).map(option => {
              const unavailable = models === null || !models.some(item => item.id === option.id)
              return <div className="modal-agent-api-config__catalog-row" key={option.id}><label><Checkbox aria-label={option.id} checked={catalogModels.includes(option.id)} disabled={busy || fetching || unavailable || option.id === model} onChange={event => setCatalogModels(current => event.target.checked ? [...current, option.id] : current.filter(id => id !== option.id))} /><span>{option.id}</span></label><span className="modal-agent-api-config__efforts">{option.effortLevels.join('  ') || <EmptyValue />}</span></div>
            })}</div></div>}
            {Object.keys(roles).length > 0 && <div className="modal-agent-api-config__mapping"><span>{t('agentApi.for')}</span><span>{t('agentApi.displayName')}</span><span>{t('agentApi.requestedModel')}</span>{Object.entries(roles).map(([role, value]) => <div className="modal-agent-api-config__mapping-row" key={role}><label>{role[0].toUpperCase() + role.slice(1)}</label>{setup.displayNameRoles.includes(role) ? <Input density="compact" aria-label={`${role} ${t('agentApi.displayName')}`} value={names[role] ?? services.defaultDisplayName(agentId, selected.serviceId, value)} disabled={busy} placeholder="-" onChange={e => setNames(current => ({ ...current, [role]: e.target.value }))} /> : <span />}{modelSelect(role, value, v => { setRoles(current => ({ ...current, [role]: v })); if (names[role] === services.defaultDisplayName(agentId, selected.serviceId, value)) setNames(current => { const next = { ...current }; delete next[role]; return next }) })}</div>)}</div>}
          </> : <p className="modal-agent-api-config__empty">{t('agentApi.choose')}</p>}
          {error && <p className="modal-api-form__error" role="alert">{error}</p>}
          </div></div>
          <footer><Button type="submit" disabled={busy || !selected || (setup.supportsDefaultModel !== false && !model) || fetching || Object.values(roles).some(v => !v)}>{t(busy ? 'agentApi.applying' : 'agentApi.apply')}</Button></footer>
        </form>
      </div>
    </ActionDialog>
    {confirmation.dialog}
    {add && apiKeyImport && <ApiKeyDialog services={apiKeyImport} onClose={() => setAdd(false)} onSaved={() => { setAdd(false); void onReload() }} />}
  </>, document.body)
}
