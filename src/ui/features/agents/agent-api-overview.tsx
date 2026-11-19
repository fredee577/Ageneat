import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'
import { useAgentApiChangeConfirmation } from './agent-api-change-confirmation'
import { apiProviderLogo } from './api-provider-logo'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentApiSettingsServices } from '../../../application/agent-api-settings'
import type { ApiKeyImportServices } from '../../../application/api-key-import'
import type { AgentApiSettings, AgentApiSlot } from '../../../contracts/agent-api-settings'
import type { ApiKeySummary } from '../../../contracts/api-key-registry'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { AppError } from '../../../contracts/app-error'
import { ResourcePreviewSection } from '../../components/resource-preview-section'
import { OperationErrorModal } from '../../components/operation-error-modal'
import { AgentApiDialog } from './agent-api-dialog'
const play = new URL('../../../../asset/play.svg', import.meta.url).href
const deleteIcon = new URL('../../../../asset/trash.svg', import.meta.url).href
const settingsIcon = new URL('../../../../asset/settings.svg', import.meta.url).href
export function AgentApiOverview({ agentId, agent, services, apiKeyImport, projectPath }: { projectPath?: string; agentId: string; agent: { name: string; logo: string }; services: AgentApiSettingsServices; apiKeyImport?: ApiKeyImportServices }) {
  const { t } = useTranslation()
  const confirmation = useAgentApiChangeConfirmation()
  const [state, setState] = useState<AgentApiSettings | null>(null)
  const [keys, setKeys] = useState<ApiKeySummary[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const [removing, setRemoving] = useState<AgentApiSlot | null>(null)
  const [editing, setEditing] = useState<AgentApiSlot | 'new' | null>(null)
  const mounted = useRef(true)
  const reload = async () => {
    const result = await services.load(agentId, projectPath)
    if (!mounted.current) return
    if (result.ok) { setState(result.value.settings); setKeys(result.value.keys) } else setError(result.error)
  }
  useEffect(() => { mounted.current = true; void reload().catch(() => setError({ code: 'operationFailed', params: {} })); return () => { mounted.current = false } }, [agentId, services, projectPath])
  const run = async (work: () => Promise<GatewayResult<AgentApiSettings | null>>) => {
    if (busy) return
    setBusy(true)
    try { const result = await work(); if (!mounted.current) return; if (result.ok) { if (result.value) setState(result.value) } else { setError(result.error); await reload() } }
    catch { if (mounted.current) setError({ code: 'operationFailed', params: {} }) }
    finally { if (mounted.current) setBusy(false) }
  }
  const status = (id: string, activate: () => void) => state?.activeId === id ? <span className="agent-api__active"><span className="agent-api__active-dot" aria-hidden="true" />{t('agentApi.inUse')}</span> : <button type="button" className="agent-api__icon" title={t('agentApi.activate')} aria-label={t('agentApi.activate')} disabled={busy || !state} onClick={activate}><img src={play} alt="" /></button>
  return <ResourcePreviewSection title={t('newProject.model').toUpperCase()}>
    <div className="agent-api">
      {!projectPath && services.setup(agentId)?.officialLogin && <div className="agent-api__row"><img className="agent-api__logo" src={agent.logo} alt="" /><span className="project-preview-resource__name">{t('agentApi.official')}</span>{status('official', () => void run(() => services.official(agentId, state!.revision, confirmation.confirm)))}</div>}
      {state?.slots.map(slot => {
        const key = keys.find(k => `apiKey/${k.recordId}` === slot.request.resourceId)
        return <div className="agent-api__row" key={slot.id}>{key && <img className="agent-api__logo" src={apiProviderLogo(key.providerId)} alt="" />}<span className="project-preview-resource__name">{key?.displayName ?? t('agentApi.missingKey')}</span><button type="button" className="agent-api__icon agent-api__delete" title={t('agentApi.delete')} aria-label={`${t('agentApi.delete')} ${key?.displayName ?? slot.id}`} disabled={busy} onClick={() => setRemoving(slot)}><span aria-hidden="true" style={{ maskImage: `url("${deleteIcon}")`, WebkitMaskImage: `url("${deleteIcon}")` }} /></button><button type="button" className="agent-api__icon" title={t('agentApi.configure')} aria-label={`${t('agentApi.configure')} ${key?.displayName ?? slot.id}`} disabled={busy} onClick={() => setEditing(slot)}><img src={settingsIcon} alt="" /></button>{status(slot.id, () => void run(() => services.activate(agentId, state.revision, slot, confirmation.confirm)))}</div>
      })}
      <button type="button" className="agent-api__add" disabled={!state || busy || state.slots.length >= (projectPath ? 1 : 3)} onClick={() => setEditing('new')}>{projectPath ? `+ ${t('agentApi.projectSpecific')}` : `+ API key (${state?.slots.length ?? 0}/3)`}</button>
    </div>
    {editing && state && <AgentApiDialog projectPath={projectPath} agentId={agentId} agent={agent} services={services} apiKeyImport={apiKeyImport} settings={state} keys={keys} slot={editing === 'new' ? undefined : editing} onReload={reload} onClose={() => setEditing(null)} onSaved={next => { setState(next); setEditing(null) }} />}
    {removing && state && <ActionDialog className="modal-resource-delete modal-agent-api-delete" title={t('agentApi.deleteTitle')} modalClassName="modal--standard" initialFocus="container" busy={busy} onClose={() => { if (!busy) setRemoving(null) }} footer={<><Button variant="outline" disabled={busy} onClick={() => setRemoving(null)}>{t('buttons.cancel')}</Button><Button className="projects-clear-confirm" disabled={busy} onClick={() => void run(async () => { const result = await services.remove(agentId, state.revision, removing.id, projectPath); if (result.ok) setRemoving(null); return result })}>{t('agentApi.delete')}</Button></>}><ul><li>{t('agentApi.deleteRecord')}</li><li>{t('agentApi.keepNative')}</li><li>{t('agentApi.keepLibrary')}</li></ul></ActionDialog>}
    {confirmation.dialog}
    {error && <OperationErrorModal error={error} onClose={() => setError(null)} />}
  </ResourcePreviewSection>
}
