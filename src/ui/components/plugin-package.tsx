import { useAgentResources } from '../hooks/use-agent-ui'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PluginChildrenServices } from '../../application/plugin-children'
import type { ProjectPlugin } from '../../contracts/project-plugin'
import type { PluginChild, PluginChildren } from '../../contracts/plugin-children'
import type { AppError } from '../../contracts/app-error'
import { ResourcePreviewScopeContext } from './resource-preview-card'
import { StatusToast, useStatusToast } from './status-toast'
import { OperationErrorModal } from './operation-error-modal'

const chevron = new URL('../../../asset/chevron-right.svg', import.meta.url).href
export const PluginChildrenContext = createContext<PluginChildrenServices | null>(null)

const PackageExpansionContext = createContext<{ active: string | null; toggle: (id: string) => void } | null>(null)
export function PluginPackageList({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<string | null>(null)
  return <PackageExpansionContext.Provider value={{ active, toggle: id => setActive(current => current === id ? null : id) }}>{children}</PackageExpansionContext.Provider>
}

export function PluginPackage({ plugin, busy, disabled = false, onBusyChange, onChange, children }: {
  plugin: ProjectPlugin; busy: boolean; disabled?: boolean; onBusyChange?: (busy: boolean) => void; onChange?: () => Promise<void>
  children: (expand: ReactNode, enabled: boolean, togglePackage?: (enabled: boolean) => void, loading?: boolean) => ReactNode
}) {
  const services = useContext(PluginChildrenContext)
  const previewScope = useContext(ResourcePreviewScopeContext)
  const scope = { agentId: previewScope.agentId, ...(previewScope.scope === 'project' ? { projectPath: previewScope.projectPath } : {}) }
  const capability = useAgentResources(scope.agentId, previewScope.scope)('plugin')?.children
  const { t } = useTranslation()
  const [localOpen, setOpen] = useState(false)
  const expansion = useContext(PackageExpansionContext)
  const grouped = typeof expansion?.toggle === 'function'
  const open = grouped ? expansion.active === plugin.identifier : localOpen
  const toggleOpen = () => grouped ? expansion.toggle(plugin.identifier) : setOpen(value => !value)
  const [data, setData] = useState<PluginChildren | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const saving = useRef(false)
  const { notification, showToast, dismissToast } = useStatusToast()
  const expandable = Boolean(capability && services && plugin.resourceType === 'package' && plugin.enabled !== null)
  const scopeKey = JSON.stringify(scope)
  useEffect(() => { setData(null) }, [scopeKey, plugin.identifier])
  useEffect(() => {
    if (!expandable || !services) return
    let active = true
    setLoading(true)
    void services.load(scope, plugin).then(result => {
      if (!active) return
      if (result.ok) setData(result.value)
      else { setData(null); setError(result.error) }
    }).catch(() => { if (active) setError({ code: 'operationFailed', params: {} }) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [expandable, services, plugin.hash, plugin.identifier, scopeKey])
  const packageEnabled = data && !data.incomplete ? data.enabled : plugin.enabled === true
  const toggle = async (child: PluginChild | null, enabled: boolean) => {
    if (!services || busy || loading || saving.current || disabled || !data || data.incomplete) return
    if (child && (!capability?.toggle || !data.editable)) return
    saving.current = true; onBusyChange?.(true)
    try {
      const result = child ? await services.toggle(scope, plugin, child, enabled) : await services.setEnabled(scope, plugin, enabled)
      if (!result.ok) { setError(result.error); return }
      await onChange?.()
      setData(result.value)
      showToast(t(enabled ? 'projects.pluginEnabled' : 'projects.pluginDisabled', { name: child?.name ?? plugin.name }), enabled ? 'success' : 'error', enabled ? 'success' : 'ban')
    } catch { setError({ code: 'operationFailed', params: {} }) }
    finally { saving.current = false; onBusyChange?.(false) }
  }
  const expand = expandable ? <button type="button" className="plugin-package__expand" aria-label={plugin.name} aria-expanded={open} onClick={toggleOpen}><img src={chevron} alt="" /></button> : null
  return <div className="plugin-package">
    <div className={expandable ? 'plugin-package__header is-expandable' : 'plugin-package__header'} onClick={event => {
      if (expandable && !(event.target as HTMLElement).closest('button, input, a, .resource-preview-trigger, [role="switch"]')) toggleOpen()
    }}>
    {children(expand, packageEnabled, expandable ? enabled => void toggle(null, enabled) : undefined, expandable && (loading || !data || data.incomplete))}
    </div>
    {open && expandable && <div className="plugin-package__children" aria-busy={loading}>
      {!data && loading ? <span className="user-plugin-reason">{t('userPlugins.loadingResources')}</span> : data && <>
        {data.incomplete && <p className="user-plugin-reason">{t('userPlugins.incomplete')}</p>}
        {!data.children.length && <span className="user-plugin-reason">empty</span>}
        {data.children.map(child => <div className={`plugin-package__child${!packageEnabled ? ' is-disabled' : ''}`} key={child.field + ':' + child.path}>
          <span className="plugin-package__type">{({ extensions: 'Extension', skills: 'Skill', prompts: 'Prompt', themes: 'Theme' } as Record<string, string>)[child.field] ?? child.field}</span>
          <span className="plugin-package__name" title={child.path}>{child.name}</span>
          <input type="checkbox" className="form-checkbox" aria-label={t('userPlugins.enable', { name: child.name })} checked={child.selected ?? child.enabled} disabled={!capability?.toggle || !data.editable || !packageEnabled || disabled || busy || loading || data.incomplete} onChange={event => void toggle(child, event.target.checked)} />
        </div>)}
      </>}
    </div>}
    <StatusToast notification={notification} onDismiss={dismissToast} />
    {error && <OperationErrorModal error={error} onClose={() => setError(null)} />}
  </div>
}
