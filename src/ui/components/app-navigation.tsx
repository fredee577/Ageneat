import { useTranslation } from 'react-i18next'

type NavigationItem = 'Projects' | 'Library' | 'Agents' | 'Setting'

const navigationItems: Array<{ id: NavigationItem; labelKey: string }> = [
  { id: 'Projects', labelKey: 'navigation.projects' },
  { id: 'Library', labelKey: 'navigation.library' },
  { id: 'Agents', labelKey: 'navigation.agents' },
  { id: 'Setting', labelKey: 'navigation.settings' },
]

interface AppNavigationProps {
  activeItem: NavigationItem
  onChange: (item: NavigationItem) => void
}

export function AppNavigation({ activeItem, onChange }: AppNavigationProps) {
  const { t } = useTranslation()

  return (
    <nav className="app-navigation" aria-label={t('navigation.home')}>
      <button className="nav-home" type="button" aria-label={t('navigation.home')}>
        <span aria-hidden="true">⌂</span>
      </button>
      {navigationItems.map((item) => (
        <button
          className={`nav-item ${activeItem === item.id ? 'is-active' : ''}`}
          key={item.id}
          onClick={() => onChange(item.id)}
          type="button"
        >
          {t(item.labelKey)}
        </button>
      ))}
    </nav>
  )
}
