import type { ProjectLibraryServices } from '../../../application/project-library'
import { Button } from '../../components/button'
import { NewProjectPage } from '../projects/new-project-page'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppNavigation, type NavigationItem } from '../../components/app-navigation'
import { AppTopBar } from '../../components/app-top-bar'

export function DailyShell({ onChooseProjectFolder, projectLibrary }: { onChooseProjectFolder: (defaultPath?: string) => Promise<string | null>; projectLibrary: ProjectLibraryServices }) {
  const { t } = useTranslation()
  const [activeItem, setActiveItem] = useState<NavigationItem>('home')

  const [isNewProjectOpen, setNewProjectOpen] = useState(false)

  const pageLabelKey = activeItem === 'setting' ? 'navigation.settings' : `navigation.${activeItem}`

  return <main className="daily-shell">
    <AppTopBar>
      <AppNavigation activeItem={activeItem} onChange={setActiveItem} />
    </AppTopBar>
    {activeItem === 'projects' && isNewProjectOpen ? <NewProjectPage onChooseProjectFolder={onChooseProjectFolder} services={projectLibrary} onCancel={() => setNewProjectOpen(false)} /> : <section aria-label={t(pageLabelKey)} className="daily-page">
      <div className="daily-page-content">
        <h1>{t(`daily.${activeItem}.title`)}</h1>
        <p>{t(`daily.${activeItem}.description`)}</p>
        {(activeItem === 'projects' || activeItem === 'home') && <Button className="new-project-entry" onClick={() => { setActiveItem('projects'); setNewProjectOpen(true) }}>{t('newProject.title')}</Button>}
      </div>
    </section>}
  </main>
}
