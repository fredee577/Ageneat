import { editStatus } from '../../../application/resource-status'
import { formatPath } from '../../format-path'
import { CloseButton } from '../../components/close-button'
import { orderPinnedResources, type LibraryPinSettings } from '../../../application/library-browser'
import { ManagedResources } from '../../components/configuration-overview'
import { useResourceAutoImport } from '../../components/use-resource-auto-import'
import { configurationEditRows, configurationResourceDrafts, nextNativeResourceAction } from '../../../application/configuration-resources'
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
import { PreviewResource, NativeResourceRow, SkillMetricsHeader } from '../../components/configuration-resource-row'
import { filterLibraryResources } from '../../../application/project-library'
import { libraryPreview } from '../../../application/resource-preview'
import type { LibraryResource } from '../../../contracts/library'
import { DottedDivider } from '../../components/dotted-divider'
import { PanelHeader } from '../../components/panel-header'
import { ResourcePreviewScopeContext } from '../../components/resource-preview-card'
import { ProjectWriteControls } from '../../components/configuration-write-controls'
import { InitialSessionCard } from '../../components/initial-session-card'
import type { ConfigurationWriteServices } from '../../../application/project-write'

const supportedAgents = [
  { name: 'Codex', logo: new URL('../../../../asset/agentlogo/openai.svg', import.meta.url).href, primary: '~/.codex/skills/' },
  { name: 'Pi Agent', logo: new URL('../../../../asset/agentlogo/pi.svg', import.meta.url).href, primary: '~/.pi/agent/skills/' },
  { name: 'Gemini CLI', logo: new URL('../../../../asset/agentlogo/gemini.svg', import.meta.url).href, primary: '~/.gemini/skills/' },
  { name: 'Cursor', logo: new URL('../../../../asset/agentlogo/cursor.svg', import.meta.url).href, primary: '~/.cursor/skills/' },
  { name: 'OpenCode', logo: new URL('../../../../asset/agentlogo/opencode.svg', import.meta.url).href, primary: '~/.config/opencode/skills/' },
  { name: 'Amp', logo: new URL('../../../../asset/agentlogo/amp.svg', import.meta.url).href, primary: '~/.config/agents/skills/' },
  { name: 'Grok Build', logo: new URL('../../../../asset/agentlogo/grok.svg', import.meta.url).href, primary: '~/.grok/skills/' },
  { name: 'Kimi Code CLI', logo: new URL('../../../../asset/agentlogo/kimi.svg', import.meta.url).href, primary: '~/.kimi-code/skills/' },
  { name: 'MiniMax Code', logo: new URL('../../../../asset/agentlogo/minimax.svg', import.meta.url).href, primary: '~/.minimax/skills/' },
  { name: 'DeepSeek Harness', logo: new URL('../../../../asset/agentlogo/deepseek.svg', import.meta.url).href, primary: '~/.dsh/skills/' },
]
export function SharedSkillsPanels({ navigationGuardRef, pinSettings, autoImport, maintenance, maintenanceRound = 0, autoImportEnabled = false, services, active, onCount, defaultMode = 'symlink' }: { navigationGuardRef?: import('react').RefObject<((navigate: () => void) => void) | null>; pinSettings?: LibraryPinSettings; maintenanceRound?: number; maintenance?: ReturnType<typeof import('../../../application/project-resource-maintenance').createProjectResourceMaintenance>; autoImport?: import('../../../application/project-auto-import').ProjectAutoImportServices; autoImportEnabled?: boolean; services: SharedSkillsServices; active: boolean; onCount: (count: number | null, acknowledged?: boolean) => void; defaultMode?: SkillWriteMode }) {
  const { t } = useTranslation()
  const [loaded, setLoaded] = useState(false)
  const [view, setView] = useState<SharedSkillsView | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [pending, setPending] = useState(false)
  const [busy, setBusy] = useState(false)
  const [tip, setTip] = useState(() => {
    try { return localStorage.getItem('ageneat.sharedSkillsTipDismissed') !== 'true' } catch { return true }
  })
  const dismissTip = () => {
    setTip(false)
    // 仅记住提示偏好，不影响共享资源。 / Persist only the hint preference, not shared resources.
    try { localStorage.setItem('ageneat.sharedSkillsTipDismissed', 'true') } catch { /* 存储不可用时仍关闭。 / Still dismiss when storage is unavailable. */ }
  }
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
  const [pins, setPins] = useState<string[]>([])
  const [pinsReady, setPinsReady] = useState(false)
  const [pinBusy, setPinBusy] = useState(false)
  const pinSaving = useRef(false)
  useEffect(() => {
    if (!editing || !pinSettings) return
    let active = true
    setPinsReady(false)
    void pinSettings.load().then(result => {
      if (!active) return
      if (result.ok) { setPins(result.value.pinnedResourceIds); setPinsReady(true) }
      else setError(result.error)
    }).catch(() => { if (active) setError({ code: 'operationFailed', params: {} }) })
    return () => { active = false }
  }, [editing, pinSettings])
  const togglePin = async (id: string) => {
    if (!pinSettings || !pinsReady || pinSaving.current) return
    pinSaving.current = true; setPinBusy(true)
    try {
      const result = await pinSettings.set(id, !pins.includes(id))
      if (result.ok) setPins(result.value.pinnedResourceIds)
      else setError(result.error)
    } catch { setError({ code: 'operationFailed', params: {} }) }
    finally { pinSaving.current = false; setPinBusy(false) }
  }
  const discover = useCallback(async (acknowledged = false) => {
    const result = await services.discover()
    if (result.ok) { onCount(result.value.names.length, acknowledged) }
    else { onCount(null); setError(result.error) }
  }, [services, onCount])
  const load = useCallback(async (editing = false) => {
    setLoaded(false)
    try {
      const recovery = await services.recover()
      if (!recovery.ok) console.warn('Shared recovery failed', recovery.error)
      if (!editing) {
        const maintained = await maintenance?.run('', 'agentsSharedSkills')
        if (maintained && !maintained.ok) setError(maintained.error)
      }
      const result = await (editing || !services.loadOverview ? services.load() : services.loadOverview())
      if (!result.ok) { setError(result.error); onCount(null); return null }
      await discover()
      setPending(false); setView(result.value)
      return result.value
    } catch {
      setError({ code: 'operationFailed', params: {} }); onCount(null)
      return null
    } finally { setLoaded(true) }
  }, [services, onCount, discover, maintenance])
  useEffect(() => {
    let alive = true
    void services.discover().then(result => {
      if (!alive) return
      if (result.ok) { onCount(result.value.names.length) }
      else { onCount(null); setError(result.error) }
    }).catch(() => { if (alive) { onCount(null); setError({ code: 'operationFailed', params: {} }) } })
    return () => { alive = false }
  }, [services, onCount])
  useEffect(() => {
    if (!active) return
    let alive = true
    void (async () => {
      if (alive) await load()
    })().catch(() => { if (alive) setError({ code: 'operationFailed', params: {} }) })
    return () => { alive = false }
  }, [active, load, maintenance, maintenanceRound])
  const [importRound, setImportRound] = useState(0)
  const refreshImports = () => { autoImport?.invalidate('', 'agentsSharedSkills'); setImportRound(value => value + 1) }
  const importView = useResourceAutoImport(active && loaded && !pending ? autoImport : undefined, autoImportEnabled, 'agentsSharedSkills', importRound * 2 + Number(active))
  const imported = importView?.rows.filter(row => row.status === 'added').map(row => row.resourceId).join(',')
  useEffect(() => { if (imported) void discover() }, [imported, discover])
  const run = async (operation: () => Promise<void>) => { setBusy(true); try { await operation() } catch { setError({ code: 'operationFailed', params: {} }) } finally { setBusy(false) } }
  const edit = () => void run(async () => {
    const fresh = await load(true)
    if (!fresh) return
    const ids = [...new Set([...fresh.selection.map(resource => resource.id), ...fresh.rows.map(row => row.resourceId)])]
    const nextModes = Object.fromEntries([...fresh.rows.map(row => [row.resourceId, row.symlink ? 'symlink' : 'copy']), ...fresh.selection.map(resource => [resource.id, resource.skillMode ?? defaultMode])]) as Record<string, SkillWriteMode>
    setSelected(ids); setModes(nextModes); setNativeActions({}); setInitial(JSON.stringify([ids, nextModes, {}])); setQuery(''); setTag(''); setCategory('skill'); setEditing(true)
  })
  const dirty = JSON.stringify([selected, modes, nativeActions]) !== initial
  const pendingNavigation = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!navigationGuardRef || !active || !editing) return
    // 顶部导航也需经过编辑退出确认。 / Guard top navigation while editing.
    navigationGuardRef.current = navigate => {
      if (busy) return
      if (dirty) { pendingNavigation.current = navigate; setConfirmClose(true) }
      else navigate()
    }
    return () => { navigationGuardRef.current = null }
  }, [navigationGuardRef, active, editing, busy, dirty])
  const keepEditing = () => { pendingNavigation.current = null; setConfirmClose(false) }
  const discardEditing = () => {
    const navigate = pendingNavigation.current
    pendingNavigation.current = null
    setConfirmClose(false); setEditing(false); void load()
    navigate?.()
  }
  const close = () => { if (busy) return; if (dirty) setConfirmClose(true); else { setEditing(false); void load() } }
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
  const previewRows = configurationEditRows(drafts.native, [...new Set([...(view?.selection.map(resource => resource.id) ?? []), ...selected])].flatMap(id => candidates.find(row => row.id === id) ?? []))
  const resourceFor = (row: typeof candidates[number], overview = false): LibraryResource => ({
    id: row.id, kind: 'skill', name: row.name, description: row.library?.description ?? '',
    path: row.library?.path ?? row.native?.path ?? '', tags: row.library?.tags ?? [], estimatedTokens: 0,
    previewPath: row.native?.path ?? view?.selection.find(resource => resource.id === row.id)?.previewPath, previewTarget: view?.inspection.files.find(file => file.path === row.native?.path)?.directTarget,
    skillMetrics: row.native?.skillMetrics ?? row.library?.skillMetrics,
    skillMode: overview ? row.native?.symlink ? 'symlink' : 'copy' : modes[row.id] ?? defaultMode,
    modified: Boolean(lockedIds.has(row.id) && view?.modifiedIds.includes(row.id)),
  })
  const tags = [...new Set(view?.library.filter(resource => !resource.archivedAt).flatMap(resource => resource.tags) ?? [])]
  return <ResourcePreviewScopeContext.Provider value={{ agentId: 'agentsSharedSkills', scope: 'user', projectPath: '', revision: view?.inspection.lock?.updatedAt }}>
    <section className="shared-skills-details agents-details" hidden={!active || editing}>
      <div className="agents-details__root"><span aria-hidden="true" className="agents-details__folder-icon" /><button className="agents-details__root-path" aria-label={t('localFileActions.reveal')} title={t('localFileActions.reveal')} disabled={!view?.directoryExists} onClick={() => void run(async () => { if (view) { const result = await services.reveal(view.path); if (!result.ok) setError({ ...result.error, params: { ...result.error.params, path: view.path } }) } })}>~/.agents/skills/</button></div>
      <h2>{t('sharedSkills.supported')}<span className="shared-skills-details__intro">{t('sharedSkills.supportedDetail')}</span></h2>
      <div className="shared-skills-supported__header">{t('sharedSkills.primary')}</div>
      <ul className="shared-skills-supported">{supportedAgents.map(agent => <li key={agent.name}><span className="shared-skills-supported__agent"><img src={agent.logo} alt="" />{agent.name}</span><span className="shared-skills-supported__path">{agent.primary}</span></li>)}</ul>
      {tip && <aside className="shared-skills-tip"><div className="shared-skills-tip__dismiss"><button type="button" onClick={dismissTip}>{t('sharedSkills.dontShowAgain')}</button><CloseButton label={t('sharedSkills.dontShowAgain')} onClick={dismissTip} /></div><p>{t('sharedSkills.tipIntro')}</p><p><strong>{t('sharedSkills.recommend')}</strong> {t('sharedSkills.tipBody')}</p><p><strong>{t('sharedSkills.tipException')}</strong></p></aside>}
    </section>
    <section className="shared-skills-overview agents-content" hidden={!active || editing}>
      <PanelHeader title={t('sharedSkills.title')} description={t('sharedSkills.subtitle')} actions={<Button className="agents-content__edit" disabled={busy || !view || pending} onClick={edit}>{t('projects.edit')}</Button>} />
      <div className="agents-content__identity">{t('sharedSkills.overviewHeading')}</div>
      {pending ? null : !view ? <p>{t(loaded ? 'sharedSkills.readFailed' : 'libraryDetail.loading')}{loaded && <> <Button disabled={busy} onClick={() => void run(async () => { await load() })}>{t('libraryDetail.retry')}</Button></>}</p> : <>
        <ManagedResources resources={view.selection} autoImports={importView} showLockIndicators hasProjectLock={Boolean(view.inspection.lock)} nativeInstructions hideEmpty />
        {!view.selection.length && !importView?.rows.length && !importView?.issues.some(issue => issue.kind === 'skill') && <ResourcePreviewSection title={t('newProject.categories.skill').toUpperCase()}>{(!view.directoryExists || view.rows.length > 0) && <p className="projects-overview-message">{t(!view.directoryExists ? 'sharedSkills.missing' : 'sharedSkills.noManagedSkills')}</p>}</ResourcePreviewSection>}
      </>}
    </section>
    {editing && view && <div className="new-project-layout new-project-layout--user shared-skills-edit-layout">
      <ResourceList pinnedIds={new Set(pins)} onTogglePin={pinSettings ? id => void togglePin(id) : undefined} pinDisabled={!pinsReady || pinBusy || busy} title={t('newProject.chooseResource')} subtitle={t('newProject.library')}
        categories={[{ id: 'skill', label: t('newProject.categories.skill') }]} activeCategory={category} onCategoryChange={setCategory}
        query={query} onQueryChange={setQuery} tags={tags} activeTag={tag} onTagChange={setTag}
        selectedIds={new Set([...selected.filter(id => !drafts.nativeIds.has(id)), ...drafts.adopted.map(row => row.resourceId)])} onToggleItem={id => drafts.nativeIds.has(id) ? toggleNative(id, true) : toggle(id)}
        items={orderPinnedResources(filterLibraryResources(view.library, 'skill', query, tag), pins).map(resource => ({ id: resource.id, label: resource.name, description: resource.description, preview: libraryPreview(resource), disabled: busy }))}
        emptyMessage={t('newProject.noMatches')} />
      <section className="project-preview">
        <header className="project-preview__header"><div className="panel-header__text"><h1>{t('sharedSkills.edit')}</h1><span className="panel-header__description">~/.agents/skills/</span></div></header>
        <div className="project-preview__groups"><div className="project-preview__groups-content">
          <ResourcePreviewSection title={t('newProject.categories.skill').toUpperCase()}>
            {previewRows.length > 0 && <SkillMetricsHeader />}
            {previewRows.map(entry => {
              if (entry.native) { const row = entry.native; return <NativeResourceRow key={row.resourceId} resource={row} mode={modes[row.resourceId]} disabled={busy} onRemove={() => toggleNative(row.resourceId)} onModeChange={mode => setModes(current => ({ ...current, [row.resourceId]: mode }))} /> }
              const row = entry.selected; const resource = resourceFor(row); return <PreviewResource key={row.id} resource={resource} status={editStatus(lockedIds.has(row.id), resource.modified)} removed={!selected.includes(row.id)} reversible={Boolean(row.native) || lockedIds.has(row.id)} disabled={busy} showPath={false} onRemove={() => toggle(row.id)} onSkillModeChange={mode => setModes(current => ({ ...current, [row.id]: mode }))} /> })}
          </ResourcePreviewSection>
        </div></div>
        <footer className="project-preview__footer"><div className="project-preview__footer-row"><div className="project-preview__actions">
          <Button variant="secondary" disabled={busy} onClick={close}>{t('sharedSkills.cancel')}</Button><ProjectWriteControls scope="user" changeConfig agentId="agentsSharedSkills" path={view.path} reviewPath={view.path} resources={selected.map(resourceId => ({ resourceId }))} gitIgnoreMode={null} disabled={false} services={writeServices} onBusyChange={setBusy} beforeApply={beforeApply} onNoChanges={() => { setEditing(false); void load() }} onSaved={result => { refreshImports(); if (result.skippedSkills.length) setError({ code: 'operationFailed', params: { path: result.skippedSkills.join(', ') } }); else { setSaved(true); void discover(true).catch(() => setError({ code: 'operationFailed', params: {} })) } }} />
        </div></div></footer>
      </section>
    </div>}

    {linkPrompt && <LinkedSkillsRemovalDialog onCancel={() => answerLinks(false)} onConfirm={() => answerLinks(true)} groups={[...new Set(linkPrompt.links.map(link => link.sharedPath))].map(path => ({ name: path.split('/').at(-1)!, paths: linkPrompt.links.filter(link => link.sharedPath === path).map(link => `~/${link.path}`) }))} />}
    {saved && <InitialSessionCard state="applied" onClose={() => { setSaved(false); setEditing(false); void run(async () => { await load() }) }} />}
    {confirmClose && <ActionDialog title={t('navigationPrompt.title')} onClose={keepEditing} footer={<><Button variant="outline" onClick={keepEditing}>{t('navigationPrompt.keepEditing')}</Button><Button onClick={discardEditing}>{t('navigationPrompt.discard')}</Button></>}><p>{t('sharedSkills.discard')}</p></ActionDialog>}
    {error && active && <ActionDialog title={t('operationError.title')} onClose={() => setError(null)} footer={<Button onClick={() => setError(null)}>{t('operationError.close')}</Button>}><p>{t(`errors.${error.code}`)}</p>{typeof error.params.reason === 'string' && <p>{t(`projectImport.${error.params.reason}`, { defaultValue: error.params.reason })}</p>}{typeof error.params.path === 'string' && <code>{formatPath(error.params.path)}</code>}</ActionDialog>}
  </ResourcePreviewScopeContext.Provider>
}
