import type { PropsWithChildren, ReactNode } from 'react'

interface ComponentSectionProps extends PropsWithChildren {
  eyebrow: string
  title: string
  description?: string
  action?: ReactNode
}

export function ComponentSection({
  eyebrow,
  title,
  description,
  action,
  children,
}: ComponentSectionProps) {
  return (
    <section className="component-section">
      <div className="section-heading">
        <div>
          <p className="section-eyebrow">{eyebrow}</p>
          <h2>{title}</h2>
          {description ? <p className="section-description">{description}</p> : null}
        </div>
        {action ? <div className="section-action">{action}</div> : null}
      </div>
      <div className="section-content">{children}</div>
    </section>
  )
}
