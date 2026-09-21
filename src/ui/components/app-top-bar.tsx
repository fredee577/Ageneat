import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

interface AppTopBarProps {
  children: ReactNode
}

/** 初始化与日常页面共用的页头骨架 / Shared header frame for initialization and daily pages. */
export function AppTopBar({ children }: AppTopBarProps) {
  const { t } = useTranslation()

  return (
    <header className="app-top-bar">
      <div aria-label={t('app.brandLabel')} className="app-top-bar-brand">
        <img alt={t('app.brandAlt')} src="/asset/black-bg.svg" />
      </div>
      <span aria-hidden="true" className="app-top-bar-divider">｜</span>
      <div className="app-top-bar-capsule">{children}</div>
    </header>
  )
}
