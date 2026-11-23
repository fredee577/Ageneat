import { resourceTextError } from '../../resource-text-error'
import { EmptyValue } from '../../components/empty-value'
import type { AgentConfig } from '../../../contracts/agent-config'
import { useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { presetCopyName, presetDraft, type PresetEditorDraft, type PresetEditorServices } from '../../../application/preset-editor'
import { filterLibraryResources } from '../../../application/project-library'
import { orderPinnedResources, type LibraryPinSettings } from '../../../application/library-browser'
import { libraryPreview } from '../../../application/resource-preview'
import type { LibraryCatalog, LibraryResource } from '../../../contracts/library'
import type { SkillWriteMode } from '../../../contracts/project-write'
import { ResourceList } from '../../components/resource-list'
import { ResourcePreviewSection } from '../../components/resource-preview-section'
import { PreviewResource, SkillMetricsHeader } from '../../components/configuration-resource-row'
import { ReversibleRemove } from '../../components/reversible-remove'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'
import { Input } from '../../components/form-controls'
import { EditorSaveContext, UnsavedChangesDialog } from '../../components/unsaved-changes-dialog'
import { StatusToast, useStatusToast } from '../../components/status-toast'

const kinds = ['instruction', 'skill', 'plugin', 'mcp'] as const
export interface PresetEditorModeProps {
  agentConfig: AgentConfig
  presetId?: string
  services: PresetEditorServices
  pinSettings: LibraryPinSettings
  defaultSkillWriteMode?: SkillWriteMode
  onBusyChange(busy: boolean): void
  onCancel(): void
  onDirtyChange(dirty: boolean): void
}
export function PresetEditorMode({ agentConfig, presetId, services, pinSettings, defaultSkillWriteMode = 'symlink', onCancel, onDirtyChange, onBusyChange }: PresetEditorModeProps) {
  const { t } = useTranslation()
  const saveContext = useContext(EditorSaveContext)
  const [catalog, setCatalog] = useState<LibraryCatalog | null>(null)
  const [current, setCurrent] = useState<LibraryResource>()
  const [draft, setDraft] = useState<PresetEditorDraft>(() => presetDraft())
  const [baseline, setBaseline] = useState(() => JSON.stringify(presetDraft()))
  const [category, setCategory] = useState<string | null>('instruction'), [query, setQuery] = useState(''), [tag, setTag] = useState('')
  const [pins, setPins] = useState<string[]>([])
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [reload, setReload] = useState(0)
  const [error, setError] = useState(''), [confirmExit, setConfirmExit] = useState(false)
  const [copyName, setCopyName] = useState<string | null>(null)
  const [readonlyPrompt, setReadonlyPrompt] = useState(false)
  const pending = useRef(false)
  const { notification, showToast, dismissToast } = useStatusToast()
  const dirty = JSON.stringify(draft) !== baseline
  useEffect(() => { onBusyChange(busy); return () => onBusyChange(false) }, [busy, onBusyChange])
  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false) }, [dirty, onDirtyChange])
  useEffect(() => {
    let active = true
    setLoading(true)
    void services.load().then(result => {
      if (!active) return
      if (!result.ok) { setError('readFailed'); return }
      const resource = presetId ? result.value.resources.find(item => item.id === presetId && item.preset) : undefined
      if (presetId && !resource) { setError('missingPreset'); return }
      setCatalog(result.value); setCurrent(resource)
      const next = presetDraft(resource)
      setDraft(next); setBaseline(JSON.stringify(next))
      setReadonlyPrompt(next.selectedIds.some(id => result.value.resources.some(item => item.id === id && item.access === 'readOnly')))
    }).catch(() => { if (active) setError('readFailed') }).finally(() => { if (active) setLoading(false) })
    void pinSettings.load().then(result => { if (active && result.ok) setPins(result.value.pinnedResourceIds) }).catch(() => {})
    return () => { active = false }
  }, [presetId, services, pinSettings, reload])
  const resources = catalog?.resources ?? []
  const selected = draft.selectedIds.flatMap(id => resources.find(item => item.id === id) ?? [])
  const readonly = selected.filter(item => item.access === 'readOnly')
  const missing = draft.selectedIds.filter(id => !resources.some(item => item.id === id))
  const owner = missing.some(id => id.startsWith('plugin/')) ? current?.preset?.agentId ?? null : services.owner(selected)
  const ownerInfo = owner && owner !== 'all' ? agentConfig.agents[owner]?.info : undefined
  const candidates = resources.filter(item => item.kind !== 'preset' && item.access !== 'readOnly' && !item.archivedAt)
  const tags = [...new Set(candidates.filter(item => item.kind === category).flatMap(item => item.tags))].sort()
  const visible = orderPinnedResources(filterLibraryResources(candidates, category ?? '', query, tag), pins)
  const remove = (id: string) => setDraft(value => ({ ...value, selectedIds: value.selectedIds.filter(item => item !== id), skillModes: Object.fromEntries(Object.entries(value.skillModes).filter(([key]) => key !== id)) }))
  const toggle = (id: string) => {
    if (busy) return
    if (draft.selectedIds.includes(id)) { remove(id); return }
    const resource = resources.find(item => item.id === id)
    if (!resource || resource.access === 'readOnly') return
    if (!services.owner([...selected, resource])) { setError('incompatibleResource'); return }
    setDraft(value => ({ ...value, selectedIds: [...value.selectedIds, id], skillModes: resource.kind === 'skill' ? { ...value.skillModes, [id]: defaultSkillWriteMode } : value.skillModes }))
  }
  const save = async (asName?: string): Promise<boolean> => {
    if (pending.current || !catalog) return false
    pending.current = true; setBusy(true)
    try {
      const result = await services.save({ ...draft, name: asName ?? draft.name }, asName === undefined ? current : undefined)
      if (!result.ok) { setError(resourceTextError(result.error, t) ?? String(result.error.params.reason ?? 'saveFailed')); return false }
      const next = presetDraft(result.value)
      setCurrent(result.value); setDraft(next); setBaseline(JSON.stringify(next)); setCopyName(null)
      setCatalog(value => value && ({ ...value, resources: [...value.resources.filter(item => item.id !== result.value.id), result.value] }))
      showToast(t('preset.saved'), 'success')
      return true
    } catch { setError('saveFailed'); return false }
    finally { pending.current = false; setBusy(false) }
  }
  useEffect(() => { const callback = () => save(); saveContext.current = callback; return () => { if (saveContext.current === callback) saveContext.current = null } })
  const close = () => { if (pending.current) return; if (dirty) setConfirmExit(true); else onCancel() }
  const canSave = !busy && !loading && Boolean(catalog) && Boolean(draft.name.trim())
  return <><StatusToast notification={notification} onDismiss={dismissToast} /><div className="new-project-layout preset-editor-layout">
    <ResourceList title={t('newProject.chooseResource')} subtitle={t('newProject.library')} categories={kinds.map(id => ({ id, label: t(`newProject.categories.${id}`) }))} activeCategory={category} onCategoryChange={id => { setCategory(id); setTag(''); setQuery('') }} query={query} onQueryChange={setQuery} tags={tags} activeTag={tag} onTagChange={setTag} selectedIds={new Set(draft.selectedIds)} onToggleItem={toggle} loading={loading} emptyMessage={t('newProject.emptyResources')} pinnedIds={new Set(pins)} pinDisabled={busy} onTogglePin={id => { void pinSettings.set(id, !pins.includes(id)).then(result => { if (result.ok) setPins(result.value.pinnedResourceIds) }) }} items={visible.map(resource => ({ id: resource.id, label: resource.name, icon: resource.kind === 'plugin' ? (() => { const id = services.owner([resource]); return id && id !== 'all' ? agentConfig.agents[id]?.info.logo : undefined })() : undefined, preview: libraryPreview(resource), disabled: busy || resource.disabled || resource.kind === 'plugin' && !services.owner([...selected, resource]) }))} />
    <section className="project-preview" aria-labelledby="preset-editor-title">
      <header className="project-preview__header"><h1 id="preset-editor-title">{t(current ? 'presetEditor.edit' : 'presetEditor.createTitle')}</h1></header>
      <div className="project-preview__fields preset-editor-fields">
        <label className="project-field"><span>{t('libraryPage.name')} <span className="required-mark">*</span></span><Input required disabled={busy || loading} value={draft.name} onChange={event => setDraft(value => ({ ...value, name: event.target.value }))} /></label>
        <div className="project-field"><span>{t('presetEditor.for')}</span><span className="library-preset-detail__agent preset-editor-owner">{ownerInfo && <img src={ownerInfo.logo} alt="" />}<span>{owner === 'all' ? t('libraryPage.allAgents') : ownerInfo?.name ?? <EmptyValue />}</span></span></div>
        <label className="project-field preset-editor-note"><span>{t('libraryPage.note')}</span><Input placeholder={t('presetEditor.optional')} disabled={busy || loading} value={draft.note} onChange={event => setDraft(value => ({ ...value, note: event.target.value }))} /></label>
      </div>
      <div className="project-preview__groups"><div className="project-preview__groups-content">
        {missing.map(id => <div className="project-preview-resource" key={id}><ReversibleRemove name={id} removed={false} disabled={busy} onToggle={() => remove(id)}><span>{id} · {t('presetEditor.missing')}</span></ReversibleRemove></div>)}
        {!!readonly.length && <p>{t('presetEditor.readonly')} <Button variant="text" disabled={busy} onClick={() => setReadonlyPrompt(true)}>{t('preset.removeReadonly')}</Button></p>}
        {kinds.map(kind => <ResourcePreviewSection key={kind} title={t(`newProject.categories.${kind}`).toUpperCase()}>
          {kind === 'skill' && selected.some(item => item.kind === kind) && <SkillMetricsHeader />}
          {selected.filter(item => item.kind === kind && item.access !== 'readOnly').map(resource => <PreviewResource key={resource.id} resource={{ ...resource, skillMode: draft.skillModes[resource.id] ?? defaultSkillWriteMode }} showPath={false} disabled={busy} onRemove={() => remove(resource.id)} onSkillModeChange={mode => setDraft(value => ({ ...value, skillModes: { ...value.skillModes, [resource.id]: mode } }))} />)}
        </ResourcePreviewSection>)}
      </div></div>
      <footer className="project-preview__footer"><div className="project-preview__actions"><Button variant="secondary" disabled={busy} onClick={close}>{t('preset.cancel')}</Button>{current && <Button variant="secondary" disabled={!canSave} onClick={() => setCopyName(presetCopyName(draft.name, catalog!))}>{t('presetEditor.saveAs')}</Button>}<Button disabled={!canSave || Boolean(current) && !dirty} onClick={() => void save()}>{t(current ? 'libraryDetail.save' : 'presetEditor.create')}</Button></div></footer>
    </section>
  </div>
  {!loading && !catalog && <ActionDialog title={t('preset.errorTitle')} onClose={onCancel} footer={<><Button variant="secondary" onClick={onCancel}>{t('preset.cancel')}</Button><Button onClick={() => setReload(value => value + 1)}>{t('newProject.retry')}</Button></>}><p>{t('preset.errors.readFailed')}</p></ActionDialog>}
  {copyName !== null && <ActionDialog title={t('presetEditor.saveAs')} busy={busy} onClose={() => setCopyName(null)} footer={<><Button variant="secondary" disabled={busy} onClick={() => setCopyName(null)}>{t('preset.cancel')}</Button><Button disabled={busy || !copyName.trim()} onClick={() => void save(copyName)}>{t('libraryDetail.save')}</Button></>}><label>{t('libraryPage.name')}<Input value={copyName} disabled={busy} onChange={event => setCopyName(event.target.value)} /></label></ActionDialog>}
  {confirmExit && <UnsavedChangesDialog busy={busy} onKeepEditing={() => setConfirmExit(false)} onDiscard={onCancel} onSave={() => { void save().then(ok => { if (ok) onCancel() }) }} />}
  {readonlyPrompt && !!readonly.length && <ActionDialog title={t('preset.readonlyTitle')} onClose={() => setReadonlyPrompt(false)} footer={<><Button variant="secondary" onClick={() => setReadonlyPrompt(false)}>{t('preset.keepInPreset')}</Button><Button onClick={() => { readonly.forEach(item => remove(item.id)); setReadonlyPrompt(false) }}>{t('preset.removeReadonly')}</Button></>}><p>{t('presetEditor.readonly')}</p><ul>{readonly.map(item => <li key={item.id}>{item.name}</li>)}</ul></ActionDialog>}
  {!!error && catalog && <ActionDialog title={t('preset.errorTitle')} onClose={() => setError('')} footer={<Button onClick={() => setError('')}>{t('operationError.close')}</Button>}><p>{t(`preset.errors.${error}`, { defaultValue: error })}</p></ActionDialog>}
  </>
}
