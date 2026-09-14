import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppNavigation, type NavigationItem } from '../../components/app-navigation'
import { AppTopBar } from '../../components/app-top-bar'

export function DailyShell() {
  const { t } = useTranslation()
  const [activeItem, setActiveItem] = useState<NavigationItem>('home')

  const pageLabelKey = activeItem === 'setting' ? 'navigation.settings' : `navigation.${activeItem}`

  return <main className="daily-shell">
    <AppTopBar>
      <AppNavigation activeItem={activeItem} onChange={setActiveItem} />
    </AppTopBar>
    <section aria-label={t(pageLabelKey)} className="daily-page">
      <div className="daily-page-content">
        <h1>{t(`daily.${activeItem}.title`)}</h1>
        <p>{t(`daily.${activeItem}.description`)}</p>
      </div>
    </section>
  </main>
}
