import { useTranslation } from 'react-i18next'

export type NavigationItem = 'home' | 'projects' | 'library' | 'agents' | 'setting'

const navigationItems: Array<{ id: NavigationItem; labelKey: string }> = [
  { id: 'projects', labelKey: 'navigation.projects' },
  { id: 'library', labelKey: 'navigation.library' },
  { id: 'agents', labelKey: 'navigation.agents' },
  { id: 'setting', labelKey: 'navigation.settings' },
]

interface AppNavigationProps {
  activeItem: NavigationItem
  onChange: (item: NavigationItem) => void
}

export function AppNavigation({ activeItem, onChange }: AppNavigationProps) {
  const { t } = useTranslation()

  return (
    <nav className="app-navigation" aria-label={t('navigation.home')}>
      <button className={`nav-home${activeItem === 'home' ? ' is-active' : ''}`} onClick={() => onChange('home')} type="button" aria-label={t('navigation.home')}>
        <span aria-hidden="true" className="nav-home-icon" />
      </button>
      {navigationItems.map((item) => (
        <button
          className={`nav-item ${activeItem === item.id ? 'is-active' : ''}`}
          key={item.id}
        onClick={() => onChange(item.id)}
        type="button"
      >
          <span className="nav-item-label">{t(item.labelKey)}</span>
        </button>
      ))}
    </nav>
  )
}
