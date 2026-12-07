import type { PluginAutoImportState } from '../../../application/user-plugin-auto-import'
import { PluginPackage, PluginPackageList } from '../../components/plugin-package'
import { PluginResourceType } from '../../components/plugin-resource-type'
import { formatPath } from '../../format-path'
import { ResourceStatusLabel } from '../../components/resource-status-label'
import { nativePluginPreview } from '../../../application/resource-preview'
import { OverviewResourcePreview } from '../../components/resource-preview-card'
import { MissingPluginDialog } from './missing-plugin-dialog'
import type { MissingUserPlugin } from '../../../contracts/missing-user-plugins'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { applyUserPluginUpdate } from '../../../application/user-plugin'
import type { UserPlugin, UserPluginOverview as Overview, UserPluginServices } from '../../../application/user-plugin'
import type { AppError } from '../../../contracts/app-error'
import { Switch } from '../../components/switch'
import { OperationErrorModal } from '../../components/operation-error-modal'
import { StatusToast, useStatusToast } from '../../components/status-toast'

export function UserPluginRows({ data, busy, pending, autoImport = {}, blocked = false, onBusyChange, onChange, onToggle }: { data: Overview; busy: boolean; autoImport?: PluginAutoImportState; pending?: string | null; blocked?: boolean; onBusyChange?: (busy: boolean) => void; onChange?: () => Promise<void>; onToggle: (plugin: UserPlugin, enabled: boolean) => void }) {
  const { t } = useTranslation()
  return <PluginPackageList>{[...data.plugins].sort((a, b) => Number(Boolean(a.readOnly)) - Number(Boolean(b.readOnly))).map(plugin => {
    const check = plugin.validation
    const known = ['enabled', 'disabled'].includes(check.configuration.status)
    const reasons = [check.installationCheck.reason, check.configuration.reason].filter(Boolean)
    return <PluginPackage key={plugin.identifier} plugin={plugin} busy={busy} disabled={plugin.readOnly || blocked || !check.passed} onBusyChange={onBusyChange} onChange={onChange}>{(expand, enabled, togglePackage, loading) => <div className={`project-preview-resource projects-overview-resource projects-overview-plugin${plugin.readOnly ? ' is-read-only' : ''}`} key={plugin.identifier} aria-busy={pending === plugin.identifier}>
      <span className="project-preview-resource__name">{expand}<OverviewResourcePreview item={nativePluginPreview(plugin, [])} /><PluginResourceType type={plugin.resourceType} />
        {autoImport[plugin.identifier] && <ResourceStatusLabel label={t(`projects.${autoImport[plugin.identifier] === 'added' ? 'addedToLibrary' : autoImport[plugin.identifier] === 'failed' ? 'importFailed' : 'importing'}`)} />}
        {plugin.readOnly && <ResourceStatusLabel className="resource-read-only-label" label="Read-only" />}
        {!plugin.readOnly && !check.passed && <span className="user-plugin-reason">{reasons.map(reason => t(`userPlugins.reasons.${reason}`)).join(' · ')}</span>}
      </span>
      {known ? <Switch label={`Enable ${plugin.name}`} checked={enabled} className={!plugin.readOnly && busy && check.passed ? pending === plugin.identifier ? 'user-plugin-switch--pending' : 'user-plugin-switch--waiting' : undefined} disabled={plugin.readOnly || busy || blocked || loading || !check.passed} onCheckedChange={enabled => togglePackage ? togglePackage(enabled) : onToggle(plugin, enabled)} /> : <span className="user-plugin-reason">{t('userPlugins.unknown')}</span>}
    </div>}</PluginPackage>
  })}</PluginPackageList>
}

export function UserPluginOverview({ services, onChange }: { services: UserPluginServices; onChange?: (data: Overview) => void }) {
  const { t } = useTranslation()
  const [autoImport, setAutoImport] = useState<PluginAutoImportState>({})
  useEffect(() => { setAutoImport({}); return services.subscribePluginAutoImport?.(setAutoImport) }, [services])
  const [data, setData] = useState<Overview | null>(null)
  const [busy, setBusy] = useState(true)
  const [prompt, setPrompt] = useState<MissingUserPlugin[]>([])
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [failed, setFailed] = useState(false)
  const generation = useRef(0)
  const writing = useRef(false)
  const alive = useRef(false)
  const { notification, showToast, dismissToast } = useStatusToast()
  const refresh = useCallback(async () => {
    if (writing.current) return
    const id = ++generation.current
    setBusy(true)
    try {
      const result = await services.loadUserPlugins()
      if (!alive.current || id !== generation.current) return
      setFailed(!result.ok)
      if (result.ok) { setData(result.value); setPrompt(result.value.promptPlugins ?? []) }
      else { setPrompt([]); setError(result.error) }
    } catch {
      if (alive.current && id === generation.current) { setPrompt([]); setFailed(true); setError({ code: 'operationFailed', params: {} }) }
    } finally { if (alive.current && id === generation.current) setBusy(false) }
  }, [services])
  useEffect(() => {
    alive.current = true
    void refresh()
    const onFocus = () => { void refresh() }
    window.addEventListener('focus', onFocus)
    return () => { alive.current = false; generation.current++; window.removeEventListener('focus', onFocus) }
  }, [refresh])
  useEffect(() => { if (data) onChange?.(data) }, [data, onChange])
  const toggle = async (plugin: UserPlugin, enabled: boolean) => {
    if (writing.current || busy || failed || prompt.length) return
    writing.current = true
    const id = ++generation.current
    setPending(plugin.identifier)
    setBusy(true)
    try {
      const result = await services.setUserPluginEnabled(plugin, enabled)
      if (!alive.current || id !== generation.current) return
      if (result.ok) {
        setData(current => current ? applyUserPluginUpdate(current, result.value) : current)
        setFailed(false)
        showToast(t(enabled ? 'projects.pluginEnabled' : 'projects.pluginDisabled', { name: plugin.name }), enabled ? 'success' : 'error', enabled ? 'success' : 'ban')
      } else { setFailed(true); setError(result.error) }
    } catch { if (alive.current && id === generation.current) { setPrompt([]); setFailed(true); setError({ code: 'operationFailed', params: {} }) } }
    finally {
      writing.current = false
      if (alive.current && id === generation.current) { setPending(null); setBusy(false) }
    }
  }
  const choosePrompt = async (choice: 'never' | 'later' | 'add') => {
    if (writing.current || busy || !prompt.length) return
    writing.current = true
    const id = ++generation.current
    setBusy(true)
    const identifiers = prompt.map(plugin => plugin.identifier)
    try {
      if (choice === 'add') {
        const result = await services.addMissingUserPlugins?.(identifiers)
        if (!alive.current || id !== generation.current) return
        setPrompt([])
        if (result?.ok) {
          setData(result.value); setFailed(false)
          setPrompt(result.value.promptPlugins ?? [])
          showToast(t('userPlugins.added'), 'success', 'success')
        } else { setFailed(true); setError(result && !result.ok ? result.error : { code: 'unsupported', params: {} }) }
      } else {
        const result = await services.dismissMissingUserPlugins?.(identifiers, choice === 'never')
        if (!alive.current || id !== generation.current) return
        setPrompt([])
        if (!result?.ok) setError(result && !result.ok ? result.error : { code: 'unsupported', params: {} })
      }
    } catch {
      if (alive.current && id === generation.current) { setPrompt([]); setFailed(choice === 'add'); setError({ code: 'operationFailed', params: {} }) }
    } finally {
      writing.current = false
      if (alive.current && id === generation.current) setBusy(false)
    }
  }
  return <div aria-busy={busy}>
    {failed && <p role="status" className="user-plugin-reason">{t('userPlugins.failed')}</p>}
    {data?.incomplete && <p role="status" className="user-plugin-reason">{t('userPlugins.incomplete')}{data.issues.map(issue => <span key={`${issue.reason}:${issue.path}`} title={formatPath(issue.path)}> {t(`userPlugins.reasons.${issue.reason}`)}</span>)}</p>}
    {data && <UserPluginRows data={data} autoImport={autoImport} busy={busy} pending={pending} blocked={failed || prompt.length > 0} onBusyChange={value => { writing.current = value; setBusy(value) }} onChange={async () => { const result = await services.loadUserPlugins(); if (result.ok) { setData(result.value); setFailed(false) } else { setFailed(true); throw result.error } }} onToggle={(plugin, enabled) => void toggle(plugin, enabled)} />}
    {prompt.length > 0 && !error && <MissingPluginDialog plugins={prompt} busy={busy} onChoose={choice => void choosePrompt(choice)} />}
    {error && <OperationErrorModal error={error} onClose={() => setError(null)} />}
    <StatusToast notification={notification} onDismiss={dismissToast} />
  </div>
}
