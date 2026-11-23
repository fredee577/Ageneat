import { createPortal } from 'react-dom'
import star from '../../../../asset/star.svg?raw'
import { openExternalUrl } from '../../open-external-url'
import { AppUpdateControl, LatestAppVersion } from '../updates/app-update-ui'
import { useTranslation } from 'react-i18next'
import { GuideStyleReference } from './guide-style-reference'
import { GuideManagementReference } from './guide-management-reference'
import { DottedDivider } from '../../components/dotted-divider'
import { HoverInfo } from '../../components/hover-info'
import { useRef, useState } from 'react'
import type { AgentConfig } from '../../../contracts/agent-config'
import appConfig from '../../../../src-tauri/tauri.conf.json'


const quickAccessIcons = {
  projects: new URL('../../../../asset/folder-open.svg', import.meta.url).href,
  pluginScan: new URL('../../../../asset/scan-box.svg', import.meta.url).href,
  project: new URL('../../../../asset/plus.svg', import.meta.url).href,
  library: new URL('../../../../asset/playing-cards-fan.svg', import.meta.url).href,
  settings: new URL('../../../../asset/bot.svg', import.meta.url).href,
  import: new URL('../../../../asset/download.svg', import.meta.url).href,
  api: new URL('../../../../asset/plus.svg', import.meta.url).href,
}
const mask = (src: string) => ({ maskImage: `url(${JSON.stringify(src)})`, WebkitMaskImage: `url(${JSON.stringify(src)})` })

const sections = [
  { id: 'scope', title: 'homePage.scopeDifference' },
  { id: 'management', title: 'homePage.managedResources' },
  { id: 'manage-config', title: 'homePage.manageConfig.title' },
  { id: 'resource-status', title: 'homePage.resourceStatus.title' },
  { id: 'styles', title: 'homePage.styleReference' },
]

export function HomePage({ onProjects, onPluginScan, onAddApiKey, agentConfig, onNewProject, onLibrary, onAgents, onImportSkill }: { onProjects: () => void; onPluginScan?: () => void; onAddApiKey?: () => void; onImportSkill?: () => void; agentConfig: AgentConfig; onNewProject: () => void; onLibrary: () => void; onAgents: () => void }) {
  const { t } = useTranslation()
  const [active, setActive] = useState('scope')
  const content = useRef<HTMLDivElement>(null)
  const [starPointer, setStarPointer] = useState<{ x: number; y: number } | null>(null)
  const jump = (id: string) => {
    setActive(id)
    const target = content.current?.querySelector<HTMLElement>(`#guide-${id}`)
    target?.scrollIntoView({ behavior: 'instant', block: 'start' })
  }
  return <section className="home-layout" aria-label={t('homePage.home')}>
    <aside className="home-sidebar">
      <section className="home-version" aria-label={t('homePage.ageneatVersion')}>
        <div className="home-version__heading"><h1>{t('homePage.ageneat')}</h1><AppUpdateControl /></div><DottedDivider />
        <dl><div><dt>{t('homePage.currentVersion')}</dt><dd>{appConfig.version}</dd></div><div><dt>{t('homePage.latestVersion')}</dt><dd><LatestAppVersion /></dd></div></dl>
        <div className="home-version__supported"><h2>{t('homePage.supportedAgents')}</h2>
        <ul>{Object.entries(agentConfig.agents).map(([id, entry]) => entry && <li key={id}><HoverInfo content={<span className="home-version__agent-hint">{entry.info.name} - {entry.info.editions.map(edition => edition === 'cli' ? 'CLI' : 'Desktop').join(' · ')}</span>}><span className="home-version__agent" tabIndex={0} aria-label={`${entry.info.name}: ${entry.info.editions.map(edition => edition === 'cli' ? 'CLI' : 'Desktop').join(' · ')}`}><img src={entry.info.logo} alt="" /></span></HoverInfo></li>)}</ul></div>
      </section>
      <section className="home-quick" aria-label={t('homePage.quickAccess')}><h2>{t('homePage.quickAccess')}</h2><div className="home-quick__links">
        <button type="button" onClick={onNewProject}><span><i aria-hidden="true" className="home-quick__icon" style={mask(quickAccessIcons.project)} />{t('homePage.newProject')}</span></button>
        <button type="button" onClick={onProjects}><span><i aria-hidden="true" className="home-quick__icon" style={mask(quickAccessIcons.projects)} />{t('homePage.myProjects')}</span></button>
        <button type="button" onClick={onAgents}><span><i aria-hidden="true" className="home-quick__icon" style={mask(quickAccessIcons.settings)} />{t('homePage.myAgents')}</span></button>
        <button type="button" onClick={onLibrary}><span><i aria-hidden="true" className="home-quick__icon" style={mask(quickAccessIcons.library)} />{t('homePage.resourceLibrary')}</span></button>
        <button type="button" disabled={!onImportSkill} onClick={onImportSkill}><span><i aria-hidden="true" className="home-quick__icon" style={mask(quickAccessIcons.import)} />{t('homePage.importSkill')}</span></button>
        <button type="button" disabled={!onAddApiKey} onClick={onAddApiKey}><span><i aria-hidden="true" className="home-quick__icon" style={mask(quickAccessIcons.api)} />{t('homePage.addAPI')}</span></button>
        <button type="button" disabled={!onPluginScan} onClick={onPluginScan}><span><i aria-hidden="true" className="home-quick__icon" style={mask(quickAccessIcons.pluginScan)} />{t('libraryPage.pluginsScan')}</span></button>
      </div></section>
      <a className="home-star" href="https://github.com/fredee577/Ageneat" target="_blank" rel="noreferrer" onClick={event => { event.preventDefault(); void openExternalUrl(event.currentTarget.href) }}
        onPointerMove={event => {
          if (event.pointerType === 'touch') return
          setStarPointer({ x: event.clientX, y: event.clientY })
        }} onPointerLeave={() => setStarPointer(null)} onPointerCancel={() => setStarPointer(null)}>
        <span className="home-star__icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: star }} />
        <span>Star on GitHub, keep me going!</span>
        {starPointer && createPortal(<span className="home-star__pointer" style={{ left: starPointer.x, top: starPointer.y }} aria-hidden="true"><span dangerouslySetInnerHTML={{ __html: star }} /></span>, document.body)}
      </a>
    </aside>
    <section className="home-guide" aria-label={t('homePage.ageneatGuide')}>
      <nav className="home-guide__nav" aria-label={t('homePage.guideContents')}><h2><img src={new URL('../../../../asset/notepad-text.svg', import.meta.url).href} alt="" />{t('homePage.ageneatGuide')}</h2>{sections.map(section => <button type="button" key={section.id} aria-current={active === section.id ? 'location' : undefined} onClick={() => jump(section.id)}>{t(section.title)}</button>)}</nav>
      <div ref={content} className="home-guide__content" onScroll={() => {
        const root = content.current
        if (!root) return
        const top = root.getBoundingClientRect().top
        const current = sections.filter(section => (root.querySelector(`#guide-${section.id}`)?.getBoundingClientRect().top ?? Infinity) <= top + 90).at(-1)
        if (current) setActive(current.id)
      }}>
        <section id="guide-scope" className="home-guide__section">
          <h2><img src={new URL('../../../../asset/blackstar.svg', import.meta.url).href} alt="" />{t('homePage.scopeDifference')}</h2>
          <div className="home-guide__body">
            <div className="guide-table" tabIndex={0} role="region" aria-label={t('homePage.scopeDifference')}>
              <table className="guide-scope-table guide-single-table">
                <thead><tr>
                  <th scope="col" aria-label={t('homePage.scope')} />
                  <th scope="col">{t('homePage.scopeTable.location')}</th>
                  <th scope="col">{t('homePage.appliesTo')}</th>
                  <th scope="col">{t('homePage.recommendation')}</th>
                </tr></thead>
                <tbody>
                  <tr><th scope="row">{t('homePage.userScope')}</th><td className="guide-muted">{t('homePage.scopeTable.userPath')}</td><td>{t('homePage.scopeTable.userSessions')}</td><td>{t('homePage.scopeTable.userAdvice')}</td></tr>
                  <tr className="home-guide__table-divider" aria-hidden="true"><td colSpan={4}><DottedDivider /></td></tr>
                  <tr><th scope="row">{t('homePage.projectScope')}</th><td className="guide-muted">{t('homePage.scopeTable.projectPath')}</td><td>{t('homePage.scopeTable.projectSessions')}</td><td>{t('homePage.scopeTable.projectAdvice')}</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>
        <section id="guide-management" className="home-guide__section"><h2><img src={new URL('../../../../asset/blackstar.svg', import.meta.url).href} alt="" />{t('homePage.managedResources')}</h2><div className="home-guide__body"><p className="home-guide__lead">{t('homePage.libraryIsTheCentralPlaceForReusableResources')}</p><h3>{t('homePage.libraryAndProjectConfiguration')}</h3><p>{t('homePage.addingAResourceToLibraryDoesNotAutomatically')}</p><h3>{t('homePage.protectedResources')}</h3><p>{t('homePage.protectedResourcesAreReadOnlyInAgeneatEdit')}</p></div></section>
        <GuideManagementReference />
        <GuideStyleReference />
      </div>
    </section>
  </section>
}
