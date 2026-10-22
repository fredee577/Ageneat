import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'

const menuIcon = new URL('../../../../asset/menu.svg', import.meta.url).href

export function ProjectRowMenu({ name, highlight, disabled, onHide, onHighlight }: { name: string; highlight?: 'highlight1' | 'highlight2'; disabled: boolean; onHide: () => void; onHighlight: (level: 'highlight1' | 'highlight2') => void }) {
  const { t } = useTranslation()
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const icon = useRef<HTMLSpanElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!position) return
    menu.current?.querySelector('button')?.focus()
    const outside = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setPosition(null) }
    const close = () => setPosition(null)
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { close(); trigger.current?.focus() } }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [position])
  return <><button ref={trigger} type="button" disabled={disabled} className={`project-row-menu-trigger${position ? ' is-open' : ''}`} aria-label={t('projects.projectMenu', { name })} aria-expanded={!!position} onClick={() => {
    const triggerRect = trigger.current!.getBoundingClientRect()
    const iconRect = icon.current?.getBoundingClientRect() ?? triggerRect
    setPosition(position ? null : { top: Math.min(triggerRect.bottom + 3, window.innerHeight - 115), left: Math.max(8, Math.min(iconRect.left, window.innerWidth - 164)) })
  }}><span ref={icon} aria-hidden="true" style={{ maskImage: `url(${JSON.stringify(menuIcon)})`, WebkitMaskImage: `url(${JSON.stringify(menuIcon)})` }} /></button>{position && createPortal(<div ref={menu} className="project-row-menu" style={position} aria-label={t('projects.projectMenu', { name })}>
    <button type="button" onClick={() => { setPosition(null); onHide() }}>{t('projects.hide')}</button>
    {(['highlight1', 'highlight2'] as const).map(level => <button key={level} type="button" aria-pressed={highlight === level} onClick={() => { setPosition(null); onHighlight(level) }}>{t(`projects.${level}`)}{highlight === level && <span aria-hidden="true"> ✓</span>}</button>)}
  </div>, document.body)}</>
}
