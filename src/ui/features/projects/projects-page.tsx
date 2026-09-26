import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectDiscoveryResult, ProjectDiscoveryServices, ProjectListItem } from '../../../contracts/project-discovery'
import { Button } from '../../components/button'
import { AgentPickerMini } from '../../components/agent-picker-mini'
import { ListContainer } from '../../components/list-container'
import { ProjectManagementIndicator } from '../../components/project-management-indicator'
import { StatusToast, useStatusToast } from '../../components/status-toast'
import type { ProjectSessionResult, ProjectSessionServices } from '../../../contracts/project-session'
import { ProjectSessions } from './project-sessions'

const agentIcons: Record<string, string> = {
  claudeCli: new URL('../../../../asset/agentlogo/claude.svg', import.meta.url).href,
  codexCli: new URL('../../../../asset/agentlogo/openai.svg', import.meta.url).href,
  piAgent: new URL('../../../../asset/agentlogo/pi.svg', import.meta.url).href,
  hermesAgent: new URL('../../../../asset/agentlogo/hermes.png', import.meta.url).href,
}
const folderIcon = new URL('../../../../asset/folder-open.svg', import.meta.url).href
const plusIcon = new URL('../../../../asset/plus.svg', import.meta.url).href
const refreshIcon = new URL('../../../../asset/rotate-cw.svg', import.meta.url).href
const mask = (src: string) => ({ maskImage: `url(${JSON.stringify(src)})`, WebkitMaskImage: `url(${JSON.stringify(src)})` })

export function ProjectsPage({ cachedResult, onCache, onClearSessionCache, onSessionCache, services, sessionCache, sessionCacheVersion, sessions, onEditProject, onNewProject }: { cachedResult: ProjectDiscoveryResult | null; onCache: (result: ProjectDiscoveryResult) => void; onClearSessionCache: () => void; onSessionCache: (projectId: string, result: ProjectSessionResult) => void; services: ProjectDiscoveryServices; sessionCache: ReadonlyMap<string, ProjectSessionResult>; sessionCacheVersion: number; sessions: ProjectSessionServices; onEditProject: (project: ProjectListItem) => void; onNewProject: () => void }) {
  const { t } = useTranslation()
  const [projects, setProjects] = useState<ProjectListItem[]>(cachedResult?.projects ?? [])
  const [loading, setLoading] = useState(!cachedResult)
  const [filter, setFilter] = useState('all')
  const [selected, setSelected] = useState<string | null>(null)
  const loaded = useRef(false)
  const mounted = useRef(true)
  const requestVersion = useRef(0)
  const { notification, showToast, dismissToast } = useStatusToast()
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const applyResult = useCallback((result: ProjectDiscoveryResult) => {
    setProjects(result.projects)
    // 首次进入选中第一项，刷新时保留有效选择。 / Select the first project initially; preserve a valid selection on refresh.
    setSelected((current) => result.projects.some((project) => project.id === current) ? current : result.projects[0]?.id ?? null)
    onCache(result)
    if (result.incomplete) showToast(t('projects.incomplete'))
  }, [onCache, showToast, t])
  const refresh = useCallback((clearSessionCache = false) => {
    if (clearSessionCache) onClearSessionCache()
    const currentRequest = ++requestVersion.current
    setLoading(true)
    void services.load().then((result) => {
      if (mounted.current && currentRequest === requestVersion.current) applyResult(result)
    }).catch(() => {
      if (mounted.current && currentRequest === requestVersion.current) showToast(t('projects.failed'))
    }).finally(() => {
      if (mounted.current && currentRequest === requestVersion.current) setLoading(false)
    })
  }, [applyResult, onClearSessionCache, services, showToast, t])
  useEffect(() => {
    if (loaded.current) return
    loaded.current = true
    if (cachedResult) {
      applyResult(cachedResult)
      setLoading(false)
    } else refresh()
  }, [applyResult, cachedResult, refresh])
  const visible = projects.filter((project) => filter === 'all' || project.agentId === filter)
  const currentProject = visible.find((project) => project.id === selected)
  return <section className="projects-layout" aria-label={t('navigation.projects')}>
    <aside className="projects-sidebar">
      <Button className="projects-create" onClick={onNewProject}><span className="projects-icon" style={mask(plusIcon)} />{t('newProject.title')}</Button>
      <section className="projects-list-panel">
        <header className="projects-list-header"><h1>{t('projects.title')}</h1>
          <div className="projects-list-header__actions"><AgentPickerMini label={t('projects.filter')} onChange={setFilter} options={[{ id: 'all', iconText: 'All', label: t('projects.all') }, ...services.agentIds.map((id) => ({ id, icon: agentIcons[id], label: t(`initialization.agents.${id}`) }))]} value={filter} />
            <button aria-label={t('projects.refresh')} className="projects-refresh" disabled={loading} onClick={() => refresh(true)} type="button"><span aria-hidden="true" style={mask(refreshIcon)} /></button>
          </div>
        </header>
        <ListContainer className="projects-list" label={t('projects.title')} activeId={selected} onSelect={setSelected} loading={loading}
          placeholder={loading ? <p className="projects-empty">{t('projects.loading')}</p> : visible.length === 0 ? <p className="projects-empty">{t('projects.empty')}</p> : undefined}
          items={visible.map((project) => ({
            id: project.id,
            label: <span className="projects-project-label"><span aria-hidden="true" className="projects-icon" style={mask(folderIcon)} /><span className="projects-project-label__name">{project.name || t('projects.unknownPath')}</span><ProjectManagementIndicator managed={project.managed === true} /></span>,
            leading: <img className="projects-agent-logo" alt={t(`initialization.agents.${project.agentId}`)} src={agentIcons[project.agentId]} />,
            trailing: <span className="projects-row-count" aria-label={t('projects.sessionCount', { count: project.sessionCount })}>× {project.sessionCount}</span>,
          }))} />
      </section>
    </aside>
    <div className="projects-placeholders">
      <section className="projects-session-panel" aria-label={t('projects.sessions')}><h2>{t('projects.sessions')}</h2>
        {currentProject && <ProjectSessions key={currentProject.id} cachedResult={sessionCache.get(currentProject.id)} cacheVersion={sessionCacheVersion} onCache={(result) => onSessionCache(currentProject.id, result)} project={currentProject} services={sessions} notify={showToast} onDeleted={refresh} />}
      </section>
      <section aria-label={t('projects.overview')}><header className="projects-overview-header"><h2>{t('projects.overview')}<span>{t('projects.overviewHint')}</span></h2><Button className="projects-overview-edit" disabled={!currentProject?.path} onClick={() => currentProject && onEditProject(currentProject)} variant="text">{t(currentProject?.managed ? 'projects.edit' : 'projects.new')}</Button></header></section>
    </div>
    <StatusToast notification={notification} onDismiss={dismissToast} />
  </section>
}
