import { DottedDivider } from './dotted-divider'
import { useId, type ReactNode } from 'react'

const blackStarUrl = new URL('../../../asset/blackstar.svg', import.meta.url).href

export function ResourcePreviewSection({ title, children }: { title: string; children?: ReactNode }) {
  const titleId = useId()
  return <section className="resource-preview-section" aria-labelledby={titleId}>
    <h3 id={titleId} className="resource-preview-section__title"><img src={blackStarUrl} alt="" /><span>{title}</span><DottedDivider className="resource-preview-section__divider" /></h3>
    {children && <div className="resource-preview-section__content">{children}</div>}
  </section>
}
