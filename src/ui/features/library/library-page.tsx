import { formatPath } from '../../format-path'
import { EmptyValue } from '../../components/empty-value'
import { ResourceDeleteDialog } from './resource-delete-dialog'
import { ResourceTypeBadge } from '../../components/resource-type-badge'
import { NewInstructionDialog } from './new-instruction-dialog'
import { EditableDetailField } from '../../components/editable-detail-field'
import { presetAgent as resolvePresetAgent } from '../../../domain/preset-scope'
import { ApiKeyDetail, providerLogos } from './api-key-detail'
import { EditorSaveContext, UnsavedChangesDialog } from '../../components/unsaved-changes-dialog'
import { useContext } from 'react'
import { ResourceCopyDialog } from './resource-copy-dialog'
import { HoverInfo } from '../../components/hover-info'
import { BookmarkButton } from '../../components/bookmark-button'
import { InstructionDetail } from './instruction-detail'
import { ActionDialog } from '../../components/action-dialog'
import { Tag } from '../../components/tag'
import { ManagedResources } from '../projects/project-overview'
import type { AgentConfig } from '../../../contracts/agent-config'
import { DirectoryResourceDetail, type ReadLibraryTree } from './directory-resource-detail'
import { PanelHeader } from '../../components/panel-header'
import { useCallback, useEffect, useState, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { archivedLibraryItems, libraryResourceKinds, filterLibraryBrowser, type LibraryBrowserData, type LibraryBrowserItem } from '../../../application/library-browser'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { AppError } from '../../../contracts/app-error'
import { ListContainer } from '../../components/list-container'
import { Checkbox, SearchInput } from '../../components/form-controls'
import { Button } from '../../components/button'
import { IconButton } from '../../components/icon-button'
import { OperationErrorModal } from '../../components/operation-error-modal'

export interface LibrarySelection { category: string; resourceId: string | null; archived: boolean }

export interface LibraryPageProps { dismissedUnavailableKey?: string; onDismissUnavailable?: (key: string) => void; selection?: LibrarySelection; onSelectionChange?: (selection: LibrarySelection) => void; onNewPreset?: () => void; onEditPreset?: (id: string) => void; resourceDelete?: import('../../../application/library-resource-delete').ResourceDeleteServices; setArchive?: (id: string, archived: boolean) => Promise<GatewayResult<import('../../../contracts/library-archive').LibraryArchive>>; updatePresetDetails?: (resource: LibraryBrowserItem, field: 'name' | 'note', value: string) => Promise<GatewayResult<import('../../../contracts/library').LibraryResource>>; removeEntry?: (resource: LibraryBrowserItem) => Promise<GatewayResult<void>>; updateApiKeyName?: (recordId: string, name: string) => Promise<GatewayResult<string>>; updateApiKeyNote?: (recordId: string, note: string) => Promise<GatewayResult<string>>; fetchApiModels?: import('../../../application/api-key-import').ApiKeyImportServices['fetchModels']; readApiKeyValue?: (recordId: string) => Promise<GatewayResult<string>>; onPluginScan?: () => void; onAddApiKey?: () => void; onImportSkill?: () => void; copyResource?: (resource: LibraryBrowserItem, name: string) => Promise<GatewayResult<import('../../../contracts/resource-copy').ResourceCopyResult>>; pinSettings: import('../../../application/library-browser').LibraryPinSettings; readPluginFiles: (id: string, path: string) => Promise<GatewayResult<import('../../../contracts/plugin-files').PluginFiles | null>>; mcpServices: import('../../../application/library-instruction').InstructionServices; instructionServices: import('../../../application/library-instruction').InstructionServices; onDirtyChange: (dirty: boolean) => void; load: () => Promise<GatewayResult<LibraryBrowserData>>; readLibraryTree: ReadLibraryTree; saveLibraryNote?: (resource: LibraryBrowserItem, note: string) => Promise<GatewayResult<string>>; saveLibraryTags: (resource: LibraryBrowserItem, tags: string[]) => Promise<GatewayResult<string[]>>; agentConfig: AgentConfig; onRevealLibraryPath: (path: string) => Promise<GatewayResult<void>> }
const copyPlusIcon = new URL('../../../../asset/copy-plus.svg', import.meta.url).href
const archiveIcon = new URL('../../../../asset/archive.svg', import.meta.url).href
const refreshIcon = new URL('../../../../asset/rotate-cw.svg', import.meta.url).href
const unarchiveIcon = new URL('../../../../asset/square-arrow-right-exit.svg', import.meta.url).href
const trashIcon = new URL('../../../../asset/trash.svg', import.meta.url).href
const newMcpIcon = new URL('../../../../asset/cable.svg', import.meta.url).href
const newPresetIcon = new URL('../../../../asset/grid-2x2-plus.svg', import.meta.url).href
const newInstructionIcon = new URL('../../../../asset/notepad-text.svg', import.meta.url).href
const addApiKeyIcon = new URL('../../../../asset/plus.svg', import.meta.url).href
const pluginsScanIcon = new URL('../../../../asset/scan-box.svg', import.meta.url).href
const importSkillIcon = new URL('../../../../asset/download.svg', import.meta.url).href
const trashMask = { maskImage: `url(${JSON.stringify(trashIcon)})`, WebkitMaskImage: `url(${JSON.stringify(trashIcon)})` }
const actionMask = (src: string) => ({ maskImage: `url(${JSON.stringify(src)})`, WebkitMaskImage: `url(${JSON.stringify(src)})` })
const categories = libraryResourceKinds

const missingPluginPrompts = new Set<string>()

export function LibraryPage({ dismissedUnavailableKey = '', onDismissUnavailable, selection, onSelectionChange, onNewPreset, onEditPreset, resourceDelete, setArchive, updatePresetDetails, removeEntry, updateApiKeyName, updateApiKeyNote, fetchApiModels, readApiKeyValue, onPluginScan, onAddApiKey, onImportSkill, copyResource, pinSettings, load, readPluginFiles, mcpServices, instructionServices, onDirtyChange, readLibraryTree, saveLibraryNote, saveLibraryTags, agentConfig, onRevealLibraryPath }: LibraryPageProps) {
  const updateDirty = useCallback((value: boolean) => { setDirty(value); onDirtyChange(value) }, [onDirtyChange])
  const [missingPluginId, setMissingPluginId] = useState<string | null>(null)
  const [resourceDeleteTarget, setSkillDeleteTarget] = useState<LibraryBrowserItem | null>(null)
  const [skipArchiveConfirmation, setSkipArchiveConfirmation] = useState(false)
  const [dontAskAgain, setDontAskAgain] = useState(false)
  const [archiveActive, setArchiveActive] = useState(selection?.archived ?? false)
  const [archiveTarget, setArchiveTarget] = useState<LibraryBrowserItem | null>(null)
  const [archiveBusy, setArchiveBusy] = useState(false)
  const archivePending = useRef(false)
  const [creatingMcp, setCreatingMcp] = useState(false)
  const [creatingInstruction, setCreatingInstruction] = useState(false)
  const [copyTarget, setCopyTarget] = useState<LibraryBrowserItem | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<{ resource: LibraryBrowserItem; checksum?: string; presets: import('../../../contracts/library-instruction').ReferencingPreset[] } | null>(null)
  const [pins, setPins] = useState<string[]>([])
  const [pinReady, setPinReady] = useState(false)
  const [pinBusy, setPinBusy] = useState(false)
  const [editorRevision, setEditorRevision] = useState(0)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [dirty, setDirty] = useState(false)
  const editorSave = useContext(EditorSaveContext)
  const [saveBeforeLeaveBusy, setSaveBeforeLeaveBusy] = useState(false)
  const [pending, setPending] = useState<(() => void) | null>(null)
  const guard = (action: () => void) => { if (deleteBusy || archiveBusy) return; if (dirty) setPending(() => action); else action() }
  const { t } = useTranslation()
  const [data, setData] = useState<LibraryBrowserData>({ items: [], unavailableCount: 0 })
  const updateResource = useCallback((resource: import('../../../contracts/library').LibraryResource) => {
    setData(current => ({ ...current, items: current.items.map(item => item.id === resource.id ? { ...item, description: resource.description, note: resource.note, skillMetrics: resource.skillMetrics } : item) }))
  }, [])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<AppError | null>(null)
  const [category, setCategory] = useState(selection?.category ?? 'skill')
  const [tag, setTag] = useState('')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(selection?.resourceId ?? null)
  const [dismissedKey, setDismissedKey] = useState(dismissedUnavailableKey)
  const unavailableKey = data.unavailableCount ? JSON.stringify([data.unavailableCount, data.issues ?? []]) : ''
  const revealUnavailable = async (path: string) => {
    try {
      const result = await onRevealLibraryPath(path)
      if (!result.ok) setError(result.error)
    } catch { setError({ code: 'operationFailed', params: {} }) }
  }
  const dismissUnavailable = () => {
    setDismissedKey(unavailableKey)
    onDismissUnavailable?.(unavailableKey)
  }
  useEffect(() => {
    if (!loading && !error && data.unavailableCount === 0) {
      setDismissedKey('')
      onDismissUnavailable?.('')
    }
  }, [loading, error, data.unavailableCount, onDismissUnavailable])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(null)
    void Promise.all([load(), pinSettings.load()]).then(([result, pinResult]) => {
      if (!active) return
      if (pinResult.ok) { setPins(pinResult.value.pinnedResourceIds); setSkipArchiveConfirmation(pinResult.value.skipArchiveConfirmation ?? false); setPinReady(true) }
      else setError(pinResult.error)
      if (result.ok) { setData(result.value); setEditorRevision(value => value + 1) }
      else setError(result.error)
    }).catch(() => { if (active) setError({ code: 'operationFailed', params: {} }) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [load, pinSettings, refreshVersion])
  const archivedItems = archivedLibraryItems(data.items)
  const items = archiveActive ? archivedItems : filterLibraryBrowser(data.items, category, tag, query, pins)
  const selected = items.find(item => item.id === selectedId) ?? items[0]
  useEffect(() => {
    if (!loading && !error) onSelectionChange?.({ category, resourceId: selected?.id ?? null, archived: archiveActive })
  }, [loading, error, category, selected?.id, archiveActive, onSelectionChange])

  const allAgent = { name: 'All', logo: new URL('../../../../asset/agentlogo/all.svg', import.meta.url).href }
  const presetScope = selected?.preset && resolvePresetAgent(selected.preset)
  const presetAgent = presetScope === 'all' ? allAgent : presetScope ? agentConfig.agents[presetScope]?.info : undefined
  const tags = [...new Set(data.items.filter(item => !item.archivedAt && item.kind === category).flatMap(item => item.tags))].sort()
  const changeCategory = (id: string | null) => {
    if (!id || id === category && !archiveActive) return
    setArchiveActive(false)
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
  const savePresetField = async (resource: LibraryBrowserItem, field: 'name' | 'note', value: string): Promise<GatewayResult<string>> => {
    if (!updatePresetDetails) return { ok: false, error: { code: 'unsupported', params: {} } }
    const result = await updatePresetDetails(resource, field, value)
    if (!result.ok) return result
    const saved = result.value
    setData(current => ({ ...current, items: current.items.map(item => item.id === saved.id ? { ...item, name: saved.name, note: saved.note, preset: saved.preset, checksum: saved.checksum } : item) }))
    return { ok: true, value: field === 'name' ? saved.name : saved.note ?? '' }
  }
  const deleteEntry = async (resource: LibraryBrowserItem) => {
    if (!removeEntry || deleteBusy) return
    setDeleteBusy(true)
    try {
      const result = await removeEntry(resource)
      if (!result.ok) { setError(result.error); return }
      updateDirty(false); setSelectedId(null); setDeleteTarget(null)
      setData(current => ({ ...current, items: current.items.filter(item => item.id !== resource.id) }))
      if (pins.includes(resource.id)) {
        const unpin = await pinSettings.set(resource.id, false)
        if (unpin.ok) setPins(unpin.value.pinnedResourceIds)
        else setError(unpin.error)
      }
      const refreshed = await load()
      if (refreshed.ok) setData(refreshed.value)
      else setError(refreshed.error)
    } catch { setError({ code: 'operationFailed', params: {} }) }
    finally { setDeleteBusy(false) }
  }
  const prepareDelete = async (resource: LibraryBrowserItem) => {
    setMissingPluginId(null)
    if (deleteBusy) return
    if (resource.kind === 'skill' || resource.kind === 'mcp' || resource.kind === 'plugin') { if (resourceDelete) setSkillDeleteTarget(resource); return }
    if (['preset', 'apiKey'].includes(resource.kind)) {
      if (removeEntry) setDeleteTarget({ resource, presets: [] })
      return
    }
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
    if (!deleteTarget || deleteBusy) return
    if (['preset', 'apiKey'].includes(deleteTarget.resource.kind)) { await deleteEntry(deleteTarget.resource); return }
    if (!instructionServices.remove) return
    setDeleteBusy(true)
    try {
      const { resource, checksum, presets } = deleteTarget
      if (!resource.path || !checksum) return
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
  const changeArchive = async (resource: LibraryBrowserItem, archived: boolean) => {
    if (!setArchive || archivePending.current) return false
    archivePending.current = true; setArchiveBusy(true)
    try {
      const result = await setArchive(resource.id, archived)
      if (!result.ok) { setError(result.error); return false }
      setData(current => ({ ...current, items: current.items.map(item => ({ ...item, archivedAt: result.value.entries[item.id]?.archivedAt })) }))
      setSelectedId(null); setArchiveTarget(null)
      if (archived && dontAskAgain && pinSettings.setArchiveConfirmation) {
        const preference = await pinSettings.setArchiveConfirmation(true)
        if (preference.ok) setSkipArchiveConfirmation(preference.value.skipArchiveConfirmation ?? false)
        else setError(preference.error)
      }
      setDontAskAgain(false)
      return true
    } catch { setError({ code: 'operationFailed', params: {} }); return false }
    finally { archivePending.current = false; setArchiveBusy(false) }
  }
  const requestArchive = (resource: LibraryBrowserItem) => {
    if (skipArchiveConfirmation) { void changeArchive(resource, true); return }
    setDontAskAgain(false); setArchiveTarget(resource)
  }
  return <section className="library-layout" aria-label={t('libraryPage.title')}>
    <aside className="library-sidebar">
      <section className="library-panel library-categories">
        <h1><img src={new URL('../../../../asset/playing-cards-fan.svg', import.meta.url).href} alt="" />{t('libraryPage.title')}<button aria-label={t('projects.refresh')} title={t('projects.refresh')} className="projects-header-icon-button projects-refresh library-refresh" disabled={loading || deleteBusy || archiveBusy || pinBusy || saveBeforeLeaveBusy} onClick={() => guard(() => { setSelectedId(selected?.id ?? null); setLoading(true); setRefreshVersion(value => value + 1) })} type="button"><span aria-hidden="true" style={{ maskImage: `url("${refreshIcon}")`, WebkitMaskImage: `url("${refreshIcon}")` }} /></button></h1>
        <ListContainer className="library-category-list" label={t('libraryPage.categories')} activeId={archiveActive ? null : category} onSelect={id => guard(() => changeCategory(id))} items={categories.map(id => ({ id, label: id === 'apiKey' ? t('libraryPage.apiKey') : t(`newProject.categories.${id}`), trailing: <span className="library-category-count">{loading ? <EmptyValue /> : data.items.filter(resource => resource.kind === id && !resource.archivedAt).length}</span> }))} />
      </section>
      <section className="library-panel library-actions">
        <h2>{t('libraryPage.import')}</h2><div className="library-actions__imports">
        <Button disabled={!onNewPreset} onClick={() => guard(() => onNewPreset?.())}><span className="library-actions__button-content"><i className="library-actions__button-icon" style={actionMask(newPresetIcon)} aria-hidden="true" />{t('presetEditor.createTitle')}</span></Button>
        <Button disabled={!instructionServices.create} onClick={() => guard(() => setCreatingInstruction(true))}><span className="library-actions__button-content"><i className="library-actions__button-icon" style={actionMask(newInstructionIcon)} aria-hidden="true" />{t('libraryPage.newInstruction')}</span></Button>
        <Button disabled={!onImportSkill} onClick={() => guard(() => onImportSkill?.())}><span className="library-actions__button-content"><i className="library-actions__button-icon" style={actionMask(importSkillIcon)} aria-hidden="true" />{t('libraryPage.importSkill')}</span></Button>
        <Button disabled={!onPluginScan} onClick={() => guard(() => onPluginScan?.())}><span className="library-actions__button-content"><i className="library-actions__button-icon" style={actionMask(pluginsScanIcon)} aria-hidden="true" />{t('libraryPage.pluginsScan')}</span></Button>
        <Button disabled={!mcpServices.create} onClick={() => guard(() => setCreatingMcp(true))}><span className="library-actions__button-content"><i className="library-actions__button-icon" style={actionMask(newMcpIcon)} aria-hidden="true" />{t('libraryPage.addMcp')}</span></Button>
        <Button disabled={!onAddApiKey} onClick={() => guard(() => onAddApiKey?.())}><span className="library-actions__button-content"><i className="library-actions__button-icon" style={actionMask(addApiKeyIcon)} aria-hidden="true" />{t('libraryPage.addApiKey')}</span></Button></div>
      </section>
      <button className={`agents-shared-entry${archiveActive ? ' is-active' : ''}`} aria-pressed={archiveActive} onClick={() => guard(() => { setArchiveActive(true); setSelectedId(null) })}><span className="agents-shared-entry__icon" style={actionMask(archiveIcon)} aria-hidden="true" /><span>{t('libraryPage.archived')}</span><span>× {archivedItems.length}</span></button>
    </aside>
    <section className="library-panel library-browser" aria-label={t('libraryPage.resources')} aria-busy={loading}>
      {archiveActive && <h2 className="library-archive-heading">{t('libraryPage.archivedResources')}</h2>}
      {!archiveActive && <><div className="resource-list__tags" aria-label={t('libraryPage.tags')}>{['', ...tags].map(value => <Tag key={value} size="small" selected={tag === value} onClick={() => guard(() => changeFilter(value, query))} label={value || t('libraryPage.allTags')} />)}</div>
      <SearchInput aria-label={t('libraryPage.search')} placeholder={t('libraryPage.search')} value={query} onChange={event => { const value = event.target.value; guard(() => changeFilter(tag, value)) }} /></>}
      <div className="library-browser__list">
        {loading ? <p className="resource-list__message">{t('libraryPage.loading')}</p> : <>
          <ListContainer className={`library-resource-list${archiveActive ? ' library-archive-list' : ''}`} label={t('libraryPage.resourceList')} activeId={selected?.id ?? null} onSelect={id => { if (id !== selected?.id) guard(() => setSelectedId(id)) }} items={items.map(item => {
            const agent = item.agentId === 'all' ? allAgent : item.agentId ? agentConfig.agents[item.agentId]?.info : undefined
            return { id: item.id, label: item.access === 'readOnly' ? <span className="library-resource-readonly-name">{item.name}</span> : item.name, action: archiveActive ? <IconButton className="icon-button--borderless" iconSrc={unarchiveIcon} label={t('libraryPage.unarchive')} disabled={archiveBusy} onClick={() => guard(() => void changeArchive(item, false))} /> : <BookmarkButton name={item.name} pinned={pins.includes(item.id)} disabled={!pinReady || pinBusy || deleteBusy} onClick={() => void togglePin(item.id)} />, leading: archiveActive ? <span className={`resource-preview-card__type resource-preview-card__type--${item.kind} library-archive-type-icon`} title={item.kind === 'apiKey' ? t('libraryPage.apiKey') : t(`newProject.categories.${item.kind}`)}>{item.kind.charAt(0).toUpperCase()}</span> : item.apiKey && providerLogos[item.apiKey.providerId] ? <img className="library-resource-agent-logo" src={providerLogos[item.apiKey.providerId]} alt="" /> : agent ? <img className="library-resource-agent-logo" data-monochrome={item.agentId === 'codex' || undefined} src={agent.logo} alt={agent.name} /> : undefined }
          })} />
          {items.length === 0 && <p className="resource-list__message">{t('libraryPage.noResources')}</p>}
        </>}
      </div>
    </section>
    <section data-scrollbar-disabled={selected?.kind === 'instruction' || selected?.kind === 'mcp' ? 'true' : undefined} className={`library-panel library-detail${(selected?.kind === 'instruction' || selected?.kind === 'mcp') ? ' library-detail--instruction' : ''}`} aria-label={t('libraryPage.resourceDetails')}>
      {selected && <PanelHeader leading={<ResourceTypeBadge kind={selected.kind} />} title={<>{selected.name}{selected.access === 'readOnly' && <span className="library-detail-readonly"> ({t('libraryPage.readOnly')})</span>}</>} actions={<>{selected.kind === 'preset' && selected.access !== 'readOnly' && <Button aria-label={t('presetEditor.edit')} disabled={!onEditPreset} onClick={() => guard(() => onEditPreset?.(selected.id))}>{t('projects.edit')}</Button>}<HoverInfo content={t(selected.archivedAt ? 'libraryPage.unarchive' : 'libraryPage.archive')}><IconButton className="icon-button--borderless library-copy-button" iconSrc={selected.archivedAt ? unarchiveIcon : archiveIcon} label={t(selected.archivedAt ? 'libraryPage.unarchive' : 'libraryPage.archive')} disabled={!setArchive || archiveBusy} onClick={() => guard(() => selected.archivedAt ? void changeArchive(selected, false) : requestArchive(selected))} /></HoverInfo>{<>{selected.access !== 'readOnly' && (selected.kind === 'skill' || selected.kind === 'mcp') && <HoverInfo content={t('libraryPage.createCopy')}><IconButton className="icon-button--borderless library-copy-button" iconSrc={copyPlusIcon} label={t('libraryPage.createCopy')} disabled={!copyResource || !selected.path} onClick={() => guard(() => setCopyTarget(selected))} /></HoverInfo>}<Button aria-label={t(selected.kind === 'instruction' ? 'libraryPage.deleteInstruction' : 'libraryPage.deleteResource')} title={t(selected.kind === 'instruction' ? 'libraryPage.deleteInstruction' : 'libraryPage.deleteResource')} className="projects-overview-clear" variant="text" disabled={deleteBusy || ((selected.kind === 'skill' || selected.kind === 'mcp' || selected.kind === 'plugin') ? !resourceDelete : selected.kind === 'instruction' ? !instructionServices.remove || !instructionServices.prepareRemove || !selected.path : !removeEntry || !['preset', 'apiKey'].includes(selected.kind))} onClick={() => guard(() => void prepareDelete(selected))}><span aria-hidden="true" style={trashMask} /></Button></>}</>} />}
      {selected?.kind === 'apiKey' && selected.apiKey && <ApiKeyDetail key={`${selected.id}:${editorRevision}`} entry={selected.apiKey} fetchModels={fetchApiModels} readValue={readApiKeyValue} updateName={updateApiKeyName} onNameSaved={displayName => setData(current => ({ ...current, items: current.items.map(item => item.id === selected.id && item.apiKey ? { ...item, name: displayName, apiKey: { ...item.apiKey, displayName } } : item) }))} updateNote={updateApiKeyNote} onNoteSaved={note => setData(current => ({ ...current, items: current.items.map(item => item.id === selected.id && item.apiKey ? { ...item, apiKey: { ...item.apiKey, note } } : item) }))} />}
      {selected?.kind === 'preset' && <>
        <div className="library-preset-detail">
          <dl className="library-detail-fields library-preset-detail__fields">
            <EditableDetailField key={`${selected.id}:name`} label={t('libraryPage.name')} editLabel={t('apiKeyImport.editName')} value={selected.name} required update={updatePresetDetails ? value => savePresetField(selected, 'name', value) : undefined} />
            <div><dt>{t('libraryPage.presetAgent')}</dt><dd className="library-preset-detail__agent">{presetScope !== 'all' && presetAgent && <img src={presetAgent.logo} alt="" />}<span>{presetScope === 'all' ? t('libraryPage.allAgents') : presetAgent?.name ?? <EmptyValue />}</span></dd></div>
            <EditableDetailField key={`${selected.id}:note`} className="library-preset-detail__note" label={t('libraryPage.note')} editLabel={t('apiKeyImport.editNote')} value={selected.note ?? ''} update={updatePresetDetails ? value => savePresetField(selected, 'note', value) : undefined} />
          </dl>
          <ManagedResources resources={selected.presetResources ?? []} hideEmpty />
        </div>
      </>}
      {(selected?.kind === 'instruction' || selected?.kind === 'mcp') && <InstructionDetail onNameSaved={name => setData(current => ({ ...current, items: current.items.map(item => item.id === selected.id ? { ...item, name } : item) }))} onNoteSaved={note => setData(current => ({ ...current, items: current.items.map(item => item.id === selected.id ? { ...item, note } : item) }))} usage={data.usage} agentConfig={agentConfig} key={`${selected.id}:${editorRevision}`} resource={selected} services={selected.kind === 'mcp' ? mcpServices : instructionServices} onDirtyChange={updateDirty} availableTags={[...new Set(data.items.flatMap(item => item.tags))]} onReveal={onRevealLibraryPath} onTagsSaved={tags => { setSelectedId(selected.id); setData(current => ({ ...current, items: current.items.map(item => item.id === selected.id ? { ...item, tags } : item) })) }} />}
      {(selected?.kind === 'skill' || selected?.kind === 'plugin') && <DirectoryResourceDetail onMissing={() => {
        if (!resourceDelete || selected.access === 'readOnly' || missingPluginPrompts.has(selected.id)) return
        missingPluginPrompts.add(selected.id); setMissingPluginId(selected.id); setSkillDeleteTarget(selected)
      }} onSaveNote={saveLibraryNote ? async note => {
        const result = await saveLibraryNote(selected, note)
        if (result.ok) setData(current => ({ ...current, items: current.items.map(item => item.id === selected.id ? { ...item, note: result.value } : item) }))
        return result
      } : undefined} onResourceRead={updateResource} usage={data.usage} agentConfig={agentConfig} readPluginFiles={readPluginFiles} key={`${selected.id}:${editorRevision}`} resource={selected} availableTags={[...new Set(data.items.flatMap(item => item.tags))].sort()} onSaveTags={async nextTags => {
        const result = await saveLibraryTags(selected, nextTags)
        if (result.ok) setData(current => ({ ...current, items: current.items.map(item => item.id === selected.id ? { ...item, tags: result.value } : item) }))
        return result
      }} readTree={readLibraryTree} onReveal={onRevealLibraryPath} />}
    </section>
    {creatingMcp && mcpServices.create && <NewInstructionDialog create={mcpServices.create} inspectMcp={mcpServices.inspectMcp} availableTags={[...new Set(data.items.flatMap(item => item.tags))]} onClose={() => setCreatingMcp(false)} onCreated={id => {
      setCreatingMcp(false); setArchiveActive(false); setCategory('mcp'); setTag(''); setQuery(''); setSelectedId(id)
      void load().then(result => { if (result.ok) setData(result.value); else setError(result.error) }).catch(() => setError({ code: 'operationFailed', params: {} }))
    }} />}
    {creatingInstruction && instructionServices.create && <NewInstructionDialog create={instructionServices.create} availableTags={[...new Set(data.items.flatMap(item => item.tags))]} onClose={() => setCreatingInstruction(false)} onCreated={id => {
      setCreatingInstruction(false); setArchiveActive(false); setCategory('instruction'); setTag(''); setQuery(''); setSelectedId(id)
      void load().then(result => { if (result.ok) setData(result.value); else setError(result.error) }).catch(() => setError({ code: 'operationFailed', params: {} }))
    }} />}
    {copyTarget && copyResource && <ResourceCopyDialog resource={copyTarget} items={data.items} copy={copyResource} onClose={() => setCopyTarget(null)} onCreated={result => {
      setCopyTarget(null); setArchiveActive(false); setTag(''); setQuery(''); setSelectedId(result.resourceId)
      void load().then(refreshed => { if (refreshed.ok) setData(refreshed.value); else setError(refreshed.error) }).catch(() => setError({ code: 'operationFailed', params: {} }))
    }} />}
    {pending && <UnsavedChangesDialog busy={saveBeforeLeaveBusy} onKeepEditing={() => setPending(null)} onDiscard={() => { updateDirty(false); setEditorRevision(value => value + 1); pending(); setPending(null) }} onSave={async () => { setSaveBeforeLeaveBusy(true); try { if (await editorSave.current?.()) { pending(); setPending(null) } } finally { setPending(null); setSaveBeforeLeaveBusy(false) } }} />}
    {deleteTarget && <ActionDialog className="modal-delete" modalClassName="modal--standard" initialFocus="container" title={<>{t(deleteTarget.resource.kind === 'preset' ? 'libraryPage.deletePresetTitle' : deleteTarget.resource.kind === 'apiKey' ? 'libraryPage.deleteApiKeyTitle' : 'libraryPage.deleteInstructionTitle')}</>} busy={deleteBusy} onClose={() => setDeleteTarget(null)} footer={<><Button variant="secondary" disabled={deleteBusy} onClick={() => setDeleteTarget(null)}>{t('projects.clearCancel')}</Button><Button variant="danger" disabled={deleteBusy} onClick={() => void confirmDelete()}>{t('projects.clearDelete')}</Button></>}>{deleteTarget.resource.kind === 'apiKey' ? <ul className="library-delete-notes"><li>{t('libraryPage.apiKeyDeleteRecord')}</li><li>{t('libraryPage.apiKeyDeletionNote')}</li><li>{t('libraryPage.apiKeyDeleteIrreversible')}</li></ul> : <>{deleteTarget.presets.length ? <><p>{t('libraryPage.usedByPresets', { name: deleteTarget.resource.name, count: deleteTarget.presets.length })}</p>{deleteTarget.presets.map(preset => <p key={preset.resourceId}>[ {preset.name} ]</p>)}</> : <p>{t('libraryPage.deleteFromLibrary', { name: deleteTarget.resource.name })}</p>}<ul className="library-delete-notes">{deleteTarget.presets.length > 0 && <li>{t('libraryPage.referencesRemoved')}</li>}<li>{t(deleteTarget.resource.kind === 'instruction' ? 'libraryPage.writtenFilesUnaffected' : deleteTarget.resource.kind === 'preset' ? 'libraryPage.presetDeletionNote' : 'libraryPage.apiKeyDeletionNote')}</li><li>{t('libraryPage.irreversible')}</li></ul></>}</ActionDialog>}
    {resourceDeleteTarget && resourceDelete && <ResourceDeleteDialog missingPlugin={missingPluginId === resourceDeleteTarget.id} beforeRemove={missingPluginId === resourceDeleteTarget.id ? async () => {
      const checked = await readPluginFiles(resourceDeleteTarget.id, resourceDeleteTarget.path!)
      if (checked.ok && checked.value?.missing) return true
      setSkillDeleteTarget(null); setMissingPluginId(null); setEditorRevision(value => value + 1)
      return false
    } : undefined} resourceId={resourceDeleteTarget.id} name={resourceDeleteTarget.name} services={resourceDelete} onClose={() => setSkillDeleteTarget(null)} onArchive={setArchive ? () => changeArchive(resourceDeleteTarget, true) : undefined} onDeleted={() => {
      const id = resourceDeleteTarget.id
      setSkillDeleteTarget(null); setSelectedId(null); setPins(current => current.filter(pin => pin !== id))
      setData(current => ({ ...current, items: current.items.filter(item => item.id !== id) }))
      void load().then(result => { if (result.ok) setData(result.value); else setError(result.error) }).catch(() => setError({ code: 'operationFailed', params: {} }))
    }} />}
    {archiveTarget && <ActionDialog className="modal-library-archive" title={t('libraryPage.archiveTitle')} busy={archiveBusy} onClose={() => setArchiveTarget(null)} footer={<><label className="modal-library-archive__remember"><Checkbox checked={dontAskAgain} disabled={archiveBusy} onChange={event => setDontAskAgain(event.target.checked)} />{t('libraryPage.dontAskAgain')}</label><Button variant="secondary" disabled={archiveBusy} onClick={() => setArchiveTarget(null)}>{t('projects.clearCancel')}</Button><Button disabled={archiveBusy} onClick={() => void changeArchive(archiveTarget, true)}>{t('libraryPage.archive')}</Button></>}><ul className="library-archive-notes">{[1, 2, 3].map(index => <li key={index}>{t(`libraryPage.archiveNote${index}`)}</li>)}</ul></ActionDialog>}
    {!loading && !error && data.unavailableCount > 0 && unavailableKey !== dismissedKey && <ActionDialog title={t('newProject.unavailableResourcesTitle')} onClose={dismissUnavailable} closeOnBackdrop footer={<Button onClick={dismissUnavailable}>{t('operationError.close')}</Button>}><p>{t('newProject.unavailableResources', { count: data.unavailableCount })}</p>{Boolean(data.issues?.length) && <ul className="library-read-issues">{data.issues!.map((issue, index) => <li key={`${issue.path}:${index}`}><strong>{t(`newProject.categories.${issue.kind}`)} · {issue.name}</strong><p><strong>{t('libraryReadErrors.reasonLabel')}</strong> {t(`libraryReadErrors.${issue.reason}`, { field: issue.field ?? '', defaultValue: t('libraryReadErrors.invalidStructure') })}</p><p className="library-read-issues__location"><strong>{t('libraryReadErrors.pathLabel')}</strong> <button type="button" className="library-read-issues__path" title={t('localFileActions.reveal')} onClick={() => void revealUnavailable(issue.path)}>{formatPath(issue.path)}</button></p></li>)}</ul>}</ActionDialog>}
    {error && <OperationErrorModal error={error} onClose={() => setError(null)} />}
  </section>
}
