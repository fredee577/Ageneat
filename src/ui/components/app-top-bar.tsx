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
      <a aria-label={t('app.brandLabel')} className="app-top-bar-brand" href="https://github.com/fredee577/Ageneat" rel="noreferrer" target="_blank">
        <img alt={t('app.brandAlt')} className="app-top-bar-brand__logo app-top-bar-brand__logo--name-logo" src="/asset/name-logo.svg" />
        <img alt="" aria-hidden="true" className="app-top-bar-brand__logo app-top-bar-brand__logo--original" src="/asset/black-bg.svg" />
      </a>
      <span aria-hidden="true" className="app-top-bar-divider">｜</span>
      <div className="app-top-bar-capsule">{children}</div>
    </header>
  )
}
