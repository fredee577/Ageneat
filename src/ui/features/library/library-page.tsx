import { SkillCopyDialog } from './skill-copy-dialog'
import shieldSvg from '../../../../asset/shield-ellipsis.svg?raw'
import { HoverInfo } from '../../components/hover-info'
import { BookmarkButton } from '../../components/bookmark-button'
import { InstructionDetail } from './instruction-detail'
import { ActionDialog } from '../../components/action-dialog'
import { Tag } from '../../components/tag'
import { ManagedResources } from '../projects/project-overview'
import type { AgentConfig } from '../../../contracts/agent-config'
import { DirectoryResourceDetail, type ReadLibraryTree } from './directory-resource-detail'
import { PanelHeader } from '../../components/panel-header'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { filterLibraryBrowser, type LibraryBrowserData, type LibraryBrowserItem } from '../../../application/library-browser'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { AppError } from '../../../contracts/app-error'
import { ListContainer } from '../../components/list-container'
import { SearchInput } from '../../components/form-controls'
import { Button } from '../../components/button'
import { IconButton } from '../../components/icon-button'
import { DottedDivider } from '../../components/dotted-divider'
import { OperationErrorModal } from '../../components/operation-error-modal'

export interface LibraryPageProps { copySkill?: (resource: LibraryBrowserItem, name: string) => Promise<GatewayResult<import('../../../contracts/skill-copy').SkillCopyResult>>; pinSettings: import('../../../application/library-browser').LibraryPinSettings; readPluginFiles: (id: string, path: string) => Promise<GatewayResult<import('../../../contracts/plugin-files').PluginFiles | null>>; mcpServices: import('../../../application/library-instruction').InstructionServices; instructionServices: import('../../../application/library-instruction').InstructionServices; onDirtyChange: (dirty: boolean) => void; load: () => Promise<GatewayResult<LibraryBrowserData>>; readLibraryTree: ReadLibraryTree; saveLibraryTags: (resource: LibraryBrowserItem, tags: string[]) => Promise<GatewayResult<string[]>>; agentConfig: AgentConfig; onRevealLibraryPath: (path: string) => Promise<GatewayResult<void>> }
const shieldIcon = `data:image/svg+xml,${encodeURIComponent(shieldSvg.replace('stroke-width="1.5"', 'stroke-width="2"'))}`
const shieldMask = { maskImage: `url(${JSON.stringify(shieldIcon)})`, WebkitMaskImage: `url(${JSON.stringify(shieldIcon)})` }
const protectedHint = <>Protected resource · Read-only.<br />Recommended: Edit or uninstall in the native app.</>
const copyPlusIcon = new URL('../../../../asset/copy-plus.svg', import.meta.url).href
const trashIcon = new URL('../../../../asset/trash.svg', import.meta.url).href
const trashMask = { maskImage: `url(${JSON.stringify(trashIcon)})`, WebkitMaskImage: `url(${JSON.stringify(trashIcon)})` }
const categories = [
  { id: 'preset', label: 'Preset' }, { id: 'instruction', label: 'Instruction' },
  { id: 'skill', label: 'Skill' }, { id: 'plugin', label: 'Plugin' },
  { id: 'mcp', label: 'MCP' }, { id: 'apiKey', label: 'API Key' },
]

export function LibraryPage({ copySkill, pinSettings, load, readPluginFiles, mcpServices, instructionServices, onDirtyChange, readLibraryTree, saveLibraryTags, agentConfig, onRevealLibraryPath }: LibraryPageProps) {
  const updateDirty = useCallback((value: boolean) => { setDirty(value); onDirtyChange(value) }, [onDirtyChange])
  const [copyTarget, setCopyTarget] = useState<LibraryBrowserItem | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<{ resource: LibraryBrowserItem; checksum: string; presets: import('../../../contracts/library-instruction').ReferencingPreset[] } | null>(null)
  const [pins, setPins] = useState<string[]>([])
  const [pinReady, setPinReady] = useState(false)
  const [pinBusy, setPinBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [pending, setPending] = useState<(() => void) | null>(null)
  const guard = (action: () => void) => { if (deleteBusy) return; if (dirty) setPending(() => action); else action() }
  const { t } = useTranslation()
  const [data, setData] = useState<LibraryBrowserData>({ items: [], unavailableCount: 0 })
  const updateResource = useCallback((resource: import('../../../contracts/library').LibraryResource) => {
    setData(current => ({ ...current, items: current.items.map(item => item.id === resource.id ? { ...item, description: resource.description, skillMetrics: resource.skillMetrics } : item) }))
  }, [])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<AppError | null>(null)
  const [category, setCategory] = useState('skill')
  const [tag, setTag] = useState('')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    setLoading(true)
    void Promise.all([load(), pinSettings.load()]).then(([result, pinResult]) => {
      if (!active) return
      if (pinResult.ok) { setPins(pinResult.value.pinnedResourceIds); setPinReady(true) }
      else setError(pinResult.error)
      if (result.ok) setData(result.value)
      else setError(result.error)
    }).catch(() => { if (active) setError({ code: 'operationFailed', params: {} }) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [load, pinSettings])
  const items = filterLibraryBrowser(data.items, category, tag, query, pins)
  const selected = data.items.find(item => item.id === selectedId && item.kind === category) ?? items[0]
  const presetAgent = selected?.preset ? agentConfig.agents[selected.preset.agentId]?.info : undefined
  const tags = [...new Set(data.items.filter(item => item.kind === category).flatMap(item => item.tags))].sort()
  const changeCategory = (id: string | null) => {
    if (!id || id === category) return
    setCategory(id); setTag(''); setQuery(''); setSelectedId(null)
  }
  const changeFilter = (nextTag: string, nextQuery: string) => {
    const next = filterLibraryBrowser(data.items, category, nextTag, nextQuery, pins)
    setSelectedId(next.some(item => item.id === selected?.id) ? selected!.id : next[0]?.id ?? null)
    setTag(nextTag); setQuery(nextQuery)
  }
  const togglePin = async (id: string) => {
    if (pinBusy || !pinReady) return
    setSelectedId(selected?.id ?? null)
    setPinBusy(true)
    try {
      const result = await pinSettings.set(id, !pins.includes(id))
      if (result.ok) setPins(result.value.pinnedResourceIds)
      else setError(result.error)
    } catch { setError({ code: 'operationFailed', params: {} }) }
    finally { setPinBusy(false) }
  }
  const prepareDelete = async (resource: LibraryBrowserItem) => {
    if (deleteBusy || !instructionServices.remove || !instructionServices.prepareRemove || !resource.path) return
    setDeleteBusy(true)
    try {
      const result = await instructionServices.prepareRemove(resource.id, resource.path)
      if (result.ok) setDeleteTarget({ resource, ...result.value })
      else setError(result.error)
    } catch { setError({ code: 'operationFailed', params: {} }) }
    finally { setDeleteBusy(false) }
  }
  const confirmDelete = async () => {
    if (!deleteTarget || deleteBusy || !instructionServices.remove) return
    setDeleteBusy(true)
    try {
      const { resource, checksum, presets } = deleteTarget
      if (!resource.path) return
      const result = await instructionServices.remove({ resourceId: resource.id, path: resource.path, expectedChecksum: checksum, expectedPresets: presets })
      if (!result.ok) { setError(result.error); return }
      if (pins.includes(resource.id)) {
        const unpin = await pinSettings.set(resource.id, false)
        if (unpin.ok) setPins(unpin.value.pinnedResourceIds)
        else setError(unpin.error)
      }
      updateDirty(false); setSelectedId(null); setDeleteTarget(null)
      setData(current => ({ ...current, items: current.items.filter(item => item.id !== resource.id) }))
      const refreshed = await load()
      if (refreshed.ok) setData(refreshed.value)
      else setError(refreshed.error)
    } catch { setError({ code: 'operationFailed', params: {} }) }
    finally { setDeleteBusy(false) }
  }
  return <section className="library-layout" aria-label="Ageneat Library">
    <aside className="library-sidebar">
      <section className="library-panel library-categories">
        <h1><img src={new URL('../../../../asset/playing-cards-fan.svg', import.meta.url).href} alt="" />Ageneat Library</h1>
        <ListContainer className="library-category-list" label="Resource categories" activeId={category} onSelect={id => guard(() => changeCategory(id))} items={categories.map(item => ({ ...item, trailing: <span className="library-category-count">{loading ? '—' : data.items.filter(resource => resource.kind === item.id).length}</span> }))} />
      </section>
      <section className="library-panel library-actions">
        <h2>Maintenance</h2><p>Last scan: —</p><Button disabled>Maintenance Scan</Button>
        <DottedDivider />
        <h2>Import</h2><Button disabled>Add API Key</Button><Button disabled>Import Skill</Button>
      </section>
    </aside>
    <section className="library-panel library-browser" aria-label="Resources" aria-busy={loading}>
      <div className="resource-list__tags" aria-label="Tags">{['', ...tags].map(value => <Tag key={value} size="small" selected={tag === value} onClick={() => guard(() => changeFilter(value, query))} label={value || 'All tags'} />)}</div>
      <SearchInput aria-label="Search resources" placeholder="Search resources" value={query} onChange={event => { const value = event.target.value; guard(() => changeFilter(tag, value)) }} />
      <div className="library-browser__list">
        {loading ? <p className="resource-list__message">Loading…</p> : <>
          {data.unavailableCount > 0 && <p className="resource-list__message" role="status">{t('newProject.unavailableResources', { count: data.unavailableCount })}</p>}
          <ListContainer className="library-resource-list" label="Resource list" activeId={selected?.id ?? null} onSelect={id => { if (id !== selected?.id) guard(() => setSelectedId(id)) }} items={items.map(item => {
            const agent = item.agentId ? agentConfig.agents[item.agentId]?.info : undefined
            return { id: item.id, label: item.name, action: <BookmarkButton name={item.name} pinned={pins.includes(item.id)} disabled={!pinReady || pinBusy || deleteBusy} onClick={() => void togglePin(item.id)} />, leading: agent ? <img className="library-resource-agent-logo" data-monochrome={item.agentId === 'codex' || undefined} src={agent.logo} alt={agent.name} /> : undefined }
          })} />
          {items.length === 0 && <p className="resource-list__message">No resources found.</p>}
        </>}
      </div>
    </section>
    <section className={`library-panel library-detail${selected?.kind === 'instruction' ? ' library-detail--instruction' : ''}`} aria-label="Resource details">
      {selected && <PanelHeader title={selected.name} actions={selected.access === 'readOnly' ?
        <HoverInfo content={protectedHint} direction="left"><span className="library-detail-protected" tabIndex={0}><span className="library-detail-protected-icon" style={shieldMask} aria-hidden="true" />Readonly</span></HoverInfo> :
        <>{selected.kind === 'skill' && <HoverInfo content="Create new copy"><IconButton className="icon-button--borderless library-copy-button" iconSrc={copyPlusIcon} label="Create new copy" disabled={!copySkill || !selected.path} onClick={() => guard(() => setCopyTarget(selected))} /></HoverInfo>}{selected.kind === 'instruction' ? <Button aria-label="Delete instruction" title="Delete instruction" className="projects-overview-clear" variant="text" disabled={deleteBusy || !instructionServices.remove || !instructionServices.prepareRemove || !selected.path} onClick={() => guard(() => void prepareDelete(selected))}><span aria-hidden="true" style={trashMask} /></Button> : <IconButton className="icon-button--borderless" disabled iconSrc={trashIcon} label="Delete resource" />}</>} />}
      {selected?.kind === 'preset' && <>
        {presetAgent && <div className="agents-content__identity"><img src={presetAgent.logo} alt="" /><span>{presetAgent.name}</span></div>}
        <ManagedResources resources={selected.presetResources ?? []} hideEmpty />
      </>}
      {(selected?.kind === 'instruction' || selected?.kind === 'mcp') && <InstructionDetail usage={data.usage} agentConfig={agentConfig} key={selected.id} resource={selected} services={selected.kind === 'mcp' ? mcpServices : instructionServices} onDirtyChange={updateDirty} availableTags={[...new Set(data.items.flatMap(item => item.tags))]} onReveal={onRevealLibraryPath} onTagsSaved={tags => { setSelectedId(selected.id); setData(current => ({ ...current, items: current.items.map(item => item.id === selected.id ? { ...item, tags } : item) })) }} />}
      {(selected?.kind === 'skill' || selected?.kind === 'plugin') && <DirectoryResourceDetail onResourceRead={updateResource} usage={data.usage} agentConfig={agentConfig} readPluginFiles={readPluginFiles} key={selected.id} resource={selected} availableTags={[...new Set(data.items.flatMap(item => item.tags))].sort()} onSaveTags={async nextTags => {
        const result = await saveLibraryTags(selected, nextTags)
        if (result.ok) setData(current => ({ ...current, items: current.items.map(item => item.id === selected.id ? { ...item, tags: result.value } : item) }))
        return result
      }} readTree={readLibraryTree} onReveal={onRevealLibraryPath} />}
    </section>
    {copyTarget && copySkill && <SkillCopyDialog resource={copyTarget} items={data.items} copy={copySkill} onClose={() => setCopyTarget(null)} onCreated={result => {
      setCopyTarget(null); setTag(''); setQuery(''); setSelectedId(result.resourceId)
      void load().then(refreshed => { if (refreshed.ok) setData(refreshed.value); else setError(refreshed.error) }).catch(() => setError({ code: 'operationFailed', params: {} }))
    }} />}
    {pending && <ActionDialog title="Unsaved changes" onClose={() => setPending(null)} footer={<><Button onClick={() => setPending(null)}>Keep editing</Button><Button onClick={() => { pending(); setPending(null) }}>Discard</Button></>}><p>Discard unsaved changes?</p></ActionDialog>}
    {deleteTarget && <ActionDialog title={<span className="projects-clear-dialog__warning">Delete instruction?</span>} busy={deleteBusy} onClose={() => setDeleteTarget(null)} footer={<><Button variant="secondary" disabled={deleteBusy} onClick={() => setDeleteTarget(null)}>Cancel</Button><Button className="projects-clear-confirm" disabled={deleteBusy} onClick={() => void confirmDelete()}>Delete</Button></>}>{deleteTarget.presets.length ? <><p>“{deleteTarget.resource.name}” is used by the following {deleteTarget.presets.length === 1 ? 'preset' : 'presets'}:</p>{deleteTarget.presets.map(preset => <p key={preset.resourceId}>[ {preset.name} ]</p>)}</> : <p>Delete “{deleteTarget.resource.name}” from Library?</p>}<ul className="library-delete-notes">{deleteTarget.presets.length > 0 && <li>Its references will also be removed from these presets.</li>}<li>Previously written instruction files will not be affected.</li><li>This action cannot be undone.</li></ul></ActionDialog>}
    {error && <OperationErrorModal error={error} onClose={() => setError(null)} />}
  </section>
}
