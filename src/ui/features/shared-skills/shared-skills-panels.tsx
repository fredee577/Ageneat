import { configurationResourceDrafts, nextNativeResourceAction } from '../../../application/configuration-resources'
import type { ExistingResourceDraft } from '../../../contracts/project-existing'
import { LinkedSkillsRemovalDialog } from '../../components/linked-skills-removal-dialog'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SharedSkillsServices } from '../../../application/shared-skills'
import type { SharedSkillsView, SharedSkillLinkedRemoval } from '../../../contracts/shared-skills'
import type { AppError } from '../../../contracts/app-error'
import type { ProjectPlan, SkillWriteMode } from '../../../contracts/project-write'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'
import { ResourceList } from '../../components/resource-list'
import { ResourcePreviewSection } from '../../components/resource-preview-section'
import { ReadonlyResource, PreviewResource, NativeResourceRow, SkillMetricsHeader } from '../../components/configuration-resource-row'
import { filterLibraryResources } from '../../../application/project-library'
import { libraryPreview } from '../../../application/resource-preview'
import type { LibraryResource } from '../../../contracts/library'
import { DottedDivider } from '../../components/dotted-divider'
import { PanelHeader } from '../../components/panel-header'
import { ResourcePreviewScopeContext } from '../../components/resource-preview-card'
import { ProjectWriteControls } from '../../components/configuration-write-controls'
import { InitialSessionCard } from '../../components/initial-session-card'
import type { ConfigurationWriteServices } from '../../../application/project-write'
import '../../../styles/shared-skills.css'

const supportedAgents = ['Codex', 'Pi Agent']
export function SharedSkillsPanels({ services, active, onCount, onNew, defaultMode = 'symlink' }: { services: SharedSkillsServices; active: boolean; onCount: (count: number | null) => void; onNew?: (names: string[]) => void; defaultMode?: SkillWriteMode }) {
  const { t } = useTranslation()
  const [loaded, setLoaded] = useState(false)
  const [view, setView] = useState<SharedSkillsView | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [pending, setPending] = useState(false)
  const [busy, setBusy] = useState(false)
  const [tip, setTip] = useState(true)
  const [editing, setEditing] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [modes, setModes] = useState<Record<string, SkillWriteMode>>({})
  const [initial, setInitial] = useState('')
  const [query, setQuery] = useState('')
  const [tag, setTag] = useState('')
  const [category, setCategory] = useState<string | null>('skill')
  const [saved, setSaved] = useState(false)
  const [linkPrompt, setLinkPrompt] = useState<{ links: SharedSkillLinkedRemoval[]; answer: (confirmed: boolean) => void } | null>(null)
  const [nativeActions, setNativeActions] = useState<Record<string, ExistingResourceDraft['action']>>({})
  const approvedLinks = useRef<SharedSkillLinkedRemoval[]>([])
  const discover = useCallback(async () => {
    const result = await services.discover()
    if (result.ok) { onCount(result.value.names.length); onNew?.(result.value.newNames) }
    else { onCount(null); onNew?.([]); setError(result.error) }
  }, [services, onCount, onNew])
  const load = useCallback(async () => {
    const recovery = await services.pending()
    if (!recovery.ok) { setLoaded(true); setError(recovery.error); onCount(null); return null }
    if (recovery.value) { setPending(true); onCount(null); return null }
    const result = await services.load()
    if (!result.ok) { setLoaded(true); setError(result.error); onCount(null); return null }
    setPending(false); setView(result.value); setLoaded(true); await discover()
    return result.value
  }, [services, onCount, discover])
  useEffect(() => {
    let alive = true
    void services.discover().then(result => {
      if (!alive) return
      if (result.ok) { onCount(result.value.names.length); onNew?.(result.value.newNames) }
      else { onCount(null); onNew?.([]); setError(result.error) }
    }).catch(() => { if (alive) { onCount(null); setError({ code: 'operationFailed', params: {} }) } })
    return () => { alive = false }
  }, [services, onCount, onNew])
  useEffect(() => { if (active && !view) void load().catch(() => setError({ code: 'operationFailed', params: {} })) }, [active, load])
  const run = async (operation: () => Promise<void>) => { setBusy(true); try { await operation() } catch { setError({ code: 'operationFailed', params: {} }) } finally { setBusy(false) } }
  const edit = () => void run(async () => {
    const fresh = await load()
    if (!fresh) return
    const ids = [...new Set([...fresh.rows.map(row => row.resourceId), ...fresh.selection.map(resource => resource.id)])]
    const nextModes = Object.fromEntries([...fresh.rows.map(row => [row.resourceId, row.symlink ? 'symlink' : 'copy']), ...fresh.selection.map(resource => [resource.id, resource.skillMode ?? defaultMode])]) as Record<string, SkillWriteMode>
    setSelected(ids); setModes(nextModes); setNativeActions({}); setInitial(JSON.stringify([ids, nextModes, {}])); setQuery(''); setTag(''); setCategory('skill'); setEditing(true)
  })
  const dirty = JSON.stringify([selected, modes, nativeActions]) !== initial
  const close = () => { if (busy) return; if (dirty) setConfirmClose(true); else setEditing(false) }
  const writeServices = useMemo<ConfigurationWriteServices>(() => ({
    prepareProject: () => services.prepare(view!, selected, Object.fromEntries(selected.map(id => [id, modes[id] ?? defaultMode])), nativeActions),
    resolveProjectConflicts: (plan, decisions) => services.resolve(plan, decisions),
    applyProject: plan => services.apply(plan, approvedLinks.current),
    pendingProject: () => services.pending(),
    resumeProject: () => services.resume(),
  }), [services, view, selected, modes, defaultMode, nativeActions])
  const beforeApply = async (plan: ProjectPlan) => {
    approvedLinks.current = []
    const result = await services.inspectLinks(plan)
    if (!result.ok) { setError(result.error); return false }
    if (!result.value.length) return true
    const confirmed = await new Promise<boolean>(answer => setLinkPrompt({ links: result.value, answer }))
    if (confirmed) approvedLinks.current = result.value
    return confirmed
  }
  const answerLinks = (confirmed: boolean) => { linkPrompt?.answer(confirmed); setLinkPrompt(null) }
  const drafts = configurationResourceDrafts(view?.rows ?? [], nativeActions)
  const toggleNative = (id: string, fromPicker = false) => {
    const row = drafts.native.find(row => row.resourceId === id)!
    setNativeActions(current => ({ ...current, [id]: nextNativeResourceAction(row, fromPicker) }))
  }
  const toggle = (id: string) => setSelected(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id])
  const candidates = view ? [...view.rows.map(row => ({ id: row.resourceId, name: row.name, native: row, library: view.library.find(item => item.id === row.resourceId) })), ...view.library.filter(item => !view.rows.some(row => row.resourceId === item.id)).map(item => ({ id: item.id, name: item.name, native: undefined, library: item }))] : []
  const lockedIds = new Set(view?.selection.map(resource => resource.id))
  const resourceFor = (row: typeof candidates[number], overview = false): LibraryResource => ({
    id: row.id, kind: 'skill', name: row.name, description: row.library?.description ?? '',
    path: row.library?.path ?? row.native?.path ?? '', tags: row.library?.tags ?? [], estimatedTokens: 0,
    previewPath: row.native?.path ?? view?.selection.find(resource => resource.id === row.id)?.previewPath, previewTarget: view?.inspection.files.find(file => file.path === row.native?.path)?.target,
    skillMetrics: row.native?.skillMetrics ?? row.library?.skillMetrics,
    skillMode: overview ? row.native?.symlink ? 'symlink' : 'copy' : modes[row.id] ?? defaultMode,
    modified: Boolean(lockedIds.has(row.id) && view?.modifiedIds.includes(row.id)),
  })
  const tags = [...new Set(view?.library.flatMap(resource => resource.tags) ?? [])]
  return <ResourcePreviewScopeContext.Provider value={{ agentId: 'agentsSharedSkills', scope: 'user', projectPath: '', revision: view?.inspection.lock?.updatedAt }}>
    <section className="shared-skills-details agents-details" hidden={!active || editing}>
      <div className="agents-details__root"><span aria-hidden="true" className="agents-details__folder-icon" /><button className="agents-details__root-path" aria-label={t('localFileActions.reveal')} title={t('localFileActions.reveal')} disabled={!view?.directoryExists} onClick={() => void run(async () => { if (view && !await services.reveal(view.path)) setError({ code: 'operationFailed', params: { path: view.path } }) })}>~/.agents/skills/</button></div>
      <h2>{t('sharedSkills.supported')}</h2>
      <ul className="shared-skills-supported">{supportedAgents.map(name => <li key={name}>{name}</li>)}</ul>
      {tip && <aside className="shared-skills-tip"><button aria-label={t('operationError.close')} onClick={() => setTip(false)}>×</button><p>{t('sharedSkills.tipIntro')}</p><p><strong>{t('sharedSkills.recommend')}</strong> {t('sharedSkills.tipBody')}</p><p>{t('sharedSkills.tipRisk')}</p><DottedDivider /><p><strong>{t('sharedSkills.ignore')}</strong> {t('sharedSkills.tipException')}</p></aside>}
    </section>
    <section className="shared-skills-overview agents-content" hidden={!active || editing}>
      <PanelHeader title={t('sharedSkills.title')} description={t('sharedSkills.subtitle')} actions={<Button className="agents-content__edit" disabled={busy || !view || pending} onClick={edit}>{t('projects.edit')}</Button>} />
      {pending ? <p>{t('sharedSkills.pending')} <Button disabled={busy} onClick={() => void run(async () => { const result = await services.resume(); if (!result.ok) setError(result.error); else await load() })}>{t('sharedSkills.resume')}</Button></p> : !view ? <p>{t(loaded ? 'sharedSkills.readFailed' : 'libraryDetail.loading')} <Button disabled={busy} onClick={() => void run(async () => { await load() })}>{t('libraryDetail.retry')}</Button></p> : <>
        <div className="projects-overview-resources"><ResourcePreviewSection title={t('newProject.categories.skill').toUpperCase()}>
          {view.rows.length > 0 ? <><SkillMetricsHeader />{candidates.filter(row => row.native).map(row => <ReadonlyResource key={row.id} resource={resourceFor(row, true)} showStatus managed={row.native!.managed} hasLock />)}</> : <p className="projects-overview-message">{t(view.directoryExists ? 'sharedSkills.empty' : 'sharedSkills.missing')}</p>}
        </ResourcePreviewSection></div>
      </>}
    </section>
    {editing && view && <div className="new-project-layout new-project-layout--user shared-skills-edit-layout">
      <ResourceList title={t('newProject.chooseResource')} subtitle={t('newProject.library')}
        categories={[{ id: 'skill', label: t('newProject.categories.skill') }]} activeCategory={category} onCategoryChange={setCategory}
        query={query} onQueryChange={setQuery} tags={tags} activeTag={tag} onTagChange={setTag}
        selectedIds={new Set([...selected.filter(id => !drafts.nativeIds.has(id)), ...drafts.adopted.map(row => row.resourceId)])} onToggleItem={id => drafts.nativeIds.has(id) ? toggleNative(id, true) : toggle(id)}
        items={filterLibraryResources(view.library, 'skill', query, tag).map(resource => ({ id: resource.id, label: resource.name, description: resource.description, preview: libraryPreview(resource), disabled: busy }))}
        emptyMessage={t('newProject.noMatches')} />
      <section className="project-preview">
        <header className="project-preview__header"><h1>{t('sharedSkills.edit')}</h1></header>
        <div className="project-preview__fields"><div className="project-field"><span>{t('newProject.path')}</span><span>~/.agents/skills/</span></div></div>
        <div className="project-preview__groups"><div className="project-preview__groups-content">
          <ResourcePreviewSection title={t('newProject.categories.skill').toUpperCase()}>
            {candidates.some(row => row.native || selected.includes(row.id)) && <SkillMetricsHeader />}
            {candidates.filter(row => row.native || selected.includes(row.id)).map(row => row.native && !row.native.managed
              ? <NativeResourceRow key={row.id} resource={drafts.native.find(native => native.resourceId === row.id)!} mode={modes[row.id]} disabled={busy} onRemove={() => toggleNative(row.id)} onModeChange={mode => setModes(current => ({ ...current, [row.id]: mode }))} />
              : <PreviewResource key={row.id} resource={resourceFor(row)} status={lockedIds.has(row.id) ? undefined : 'New'} removed={!selected.includes(row.id)} reversible={Boolean(row.native) || lockedIds.has(row.id)} disabled={busy} showPath={false} onRemove={() => toggle(row.id)} onSkillModeChange={mode => setModes(current => ({ ...current, [row.id]: mode }))} />)}
          </ResourcePreviewSection>
        </div></div>
        <footer className="project-preview__footer"><div className="project-preview__footer-row"><div className="project-preview__actions">
          <Button variant="secondary" disabled={busy} onClick={close}>{t('sharedSkills.cancel')}</Button><ProjectWriteControls scope="user" changeConfig checkPendingOnMount={false} agentId="agentsSharedSkills" path={view.path} reviewPath={view.path} resources={selected.map(resourceId => ({ resourceId }))} gitIgnoreMode={null} disabled={false} services={writeServices} onBusyChange={setBusy} beforeApply={beforeApply} onNoChanges={() => setEditing(false)} onSaved={result => { if (result.skippedSkills.length) setError({ code: 'operationFailed', params: { path: result.skippedSkills.join(', ') } }); else { setSaved(true); void discover().catch(() => setError({ code: 'operationFailed', params: {} })) } }} />
        </div></div></footer>
      </section>
    </div>}
    {linkPrompt && <LinkedSkillsRemovalDialog onCancel={() => answerLinks(false)} onConfirm={() => answerLinks(true)} groups={[...new Set(linkPrompt.links.map(link => link.sharedPath))].map(path => ({ name: path.split('/').at(-1)!, paths: linkPrompt.links.filter(link => link.sharedPath === path).map(link => `~/${link.path}`) }))} />}
    {saved && <InitialSessionCard state="applied" onClose={() => { setSaved(false); setEditing(false); void run(async () => { await load() }) }} />}
    {confirmClose && <ActionDialog title={t('navigationPrompt.title')} onClose={() => setConfirmClose(false)} footer={<><Button onClick={() => setConfirmClose(false)}>{t('navigationPrompt.keepEditing')}</Button><Button onClick={() => { setConfirmClose(false); setEditing(false) }}>{t('navigationPrompt.discard')}</Button></>}><p>{t('sharedSkills.discard')}</p></ActionDialog>}
    {error && active && <ActionDialog title={t('operationError.title')} onClose={() => setError(null)} footer={<Button onClick={() => setError(null)}>{t('operationError.close')}</Button>}><p>{t(`errors.${error.code}`)}</p>{typeof error.params.reason === 'string' && <p>{t(`projectImport.${error.params.reason}`, { defaultValue: error.params.reason })}</p>}{typeof error.params.path === 'string' && <code>{error.params.path}</code>}</ActionDialog>}
  </ResourcePreviewScopeContext.Provider>
}
