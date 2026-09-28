import type { ProjectLibraryServices } from '../../../application/project-library'
import { Button } from '../../components/button'
import { NewProjectPage } from '../projects/new-project-page'
import { ProjectsPage } from '../projects/projects-page'
import type { ProjectDiscoveryServices } from '../../../contracts/project-discovery'
import type { ProjectDiscoveryResult } from '../../../contracts/project-discovery'
import type { ProjectListItem } from '../../../contracts/project-discovery'
import type { ProjectListFilterSettings } from '../../../contracts/project-discovery'
import type { ProjectSessionServices } from '../../../contracts/project-session'
import type { ProjectSessionResult } from '../../../contracts/project-session'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppNavigation, type NavigationItem } from '../../components/app-navigation'
import { AppTopBar } from '../../components/app-top-bar'

export function DailyShell({ onChooseProjectFolder, projectLibrary, projectDiscovery, projectSessions, onRevealProjectFolder, projectFilterSettings }: { onChooseProjectFolder: (defaultPath?: string) => Promise<string | null>; projectLibrary: ProjectLibraryServices; projectDiscovery: ProjectDiscoveryServices; projectSessions: ProjectSessionServices; onRevealProjectFolder: (path: string) => Promise<boolean>; projectFilterSettings: { load: () => Promise<ProjectListFilterSettings>; save: (settings: ProjectListFilterSettings) => Promise<boolean> } }) {
  const { t } = useTranslation()
  const [activeItem, setActiveItem] = useState<NavigationItem>('home')

  const [isNewProjectOpen, setNewProjectOpen] = useState(false)
  const [newProjectTarget, setNewProjectTarget] = useState<{ agentId: ProjectListItem['agentId']; path: string; presetId?: string } | null>(null)
  const [projectCache, setProjectCache] = useState<ProjectDiscoveryResult | null>(null)
  const [projectSessionCache, setProjectSessionCache] = useState<ReadonlyMap<string, ProjectSessionResult>>(() => new Map())
  const [projectSessionCacheVersion, setProjectSessionCacheVersion] = useState(0)
  const [filterSettings, setFilterSettings] = useState<ProjectListFilterSettings>({ states: {} })
  const [filterSettingsReady, setFilterSettingsReady] = useState(false)
  const filterSettingsRef = useRef(filterSettings)

  useEffect(() => {
    let active = true
    void projectFilterSettings.load()
      .then((settings) => {
        if (!active) return
        filterSettingsRef.current = settings
        setFilterSettings(settings)
      })
      .catch(() => undefined)
      .finally(() => { if (active) setFilterSettingsReady(true) })
    return () => { active = false }
  }, [projectFilterSettings])

  const cacheProjectSessions = (projectId: string, result: ProjectSessionResult) => {
    setProjectSessionCache((current) => new Map(current).set(projectId, result))
  }
  const clearProjectSessionCache = () => {
    setProjectSessionCache(new Map())
    setProjectSessionCacheVersion((version) => version + 1)
  }
  const setProjectFilterState = async (id: string, enabled: boolean) => {
    const previous = filterSettingsRef.current
    const next = { states: { ...previous.states, [id]: enabled } }
    filterSettingsRef.current = next
    setFilterSettings(next)
    if (await projectFilterSettings.save(next)) return true
    if (filterSettingsRef.current === next) {
      filterSettingsRef.current = previous
      setFilterSettings(previous)
    }
    return false
  }

  const pageLabelKey = activeItem === 'setting' ? 'navigation.settings' : `navigation.${activeItem}`
  const closeNewProject = () => { setNewProjectOpen(false); setNewProjectTarget(null) }
  const openNewProject = (target: { agentId: ProjectListItem['agentId']; path: string; presetId?: string } | null = null) => {
    setNewProjectTarget(target)
    setNewProjectOpen(true)
  }
  const changeNavigation = (item: NavigationItem) => {
    closeNewProject()
    setActiveItem(item)
  }

  return <main className="daily-shell">
    <AppTopBar>
      <AppNavigation activeItem={activeItem} onChange={changeNavigation} />
    </AppTopBar>
    {activeItem === 'projects' && isNewProjectOpen ? <NewProjectPage initialProject={newProjectTarget ?? undefined} onChooseProjectFolder={onChooseProjectFolder} services={projectLibrary} onCancel={closeNewProject} /> : activeItem === 'projects' ? <ProjectsPage cachedResult={projectCache} filterSettingsReady={filterSettingsReady} onCache={setProjectCache} onClearSessionCache={clearProjectSessionCache} onSessionCache={cacheProjectSessions} projectLibrary={projectLibrary} services={projectDiscovery} sessionCache={projectSessionCache} sessionCacheVersion={projectSessionCacheVersion} sessions={projectSessions} filterStates={filterSettings.states} onFilterStateChange={setProjectFilterState} onEditProject={(project) => project.path && openNewProject({ agentId: project.agentId, path: project.path })} onReusePreviousSetup={(project, presetId) => project.path && openNewProject({ agentId: project.agentId, path: project.path, presetId })} onNewProject={() => openNewProject()} onRevealProjectFolder={onRevealProjectFolder} /> : <section aria-label={t(pageLabelKey)} className="daily-page">
      <div className="daily-page-content">
        <h1>{t(`daily.${activeItem}.title`)}</h1>
        <p>{t(`daily.${activeItem}.description`)}</p>
        {activeItem === 'home' && <Button className="new-project-entry" onClick={() => { setActiveItem('projects'); openNewProject() }}>{t('newProject.title')}</Button>}
      </div>
    </section>}
  </main>
}
