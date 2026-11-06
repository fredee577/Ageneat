import type { ReactNode } from 'react'

export interface PanelHeaderProps {
  leading?: ReactNode
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
}

export function PanelHeader({ title, description, actions, leading }: PanelHeaderProps) {
  return <header className="panel-header">
    {leading}
    <div className="panel-header__text"><h2>{title}</h2>{description && <span className="panel-header__description">{description}</span>}</div>
    {actions && <div className="panel-header__actions">{actions}</div>}
  </header>
}
