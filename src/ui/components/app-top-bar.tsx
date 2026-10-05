import type { MouseEvent, ReactNode } from 'react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useTranslation } from 'react-i18next'

interface AppTopBarProps {
  children: ReactNode
}

/** 初始化与日常页面共用的页头骨架 / Shared header frame for initialization and daily pages. */
export function AppTopBar({ children }: AppTopBarProps) {
  const { t } = useTranslation()
  const openRepository = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    void openUrl('https://github.com/fredee577/Ageneat').catch(() => window.open('https://github.com/fredee577/Ageneat', '_blank', 'noopener,noreferrer'))
  }

  return (
    <header className="app-top-bar">
      <a aria-label={t('app.brandLabel')} className="app-top-bar-brand" href="https://github.com/fredee577/Ageneat" onClick={openRepository} rel="noreferrer" target="_blank">
        <img alt={t('app.brandAlt')} className="app-top-bar-brand__logo app-top-bar-brand__logo--name-logo" src="/asset/name-logo.svg" />
        <img alt="" aria-hidden="true" className="app-top-bar-brand__logo app-top-bar-brand__logo--original" src="/asset/black-bg.svg" />
      </a>
      <span aria-hidden="true" className="app-top-bar-divider">｜</span>
      <div className="app-top-bar-capsule">{children}</div>
    </header>
  )
}
