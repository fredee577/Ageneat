import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../formatters/locale'

export type TextDisplayOverflow = 'hide' | 'expand'

export function TextDisplay({ collapseLabel = 'Show less', copyLabel = 'Copy text', expandLabel = 'Show full text', lines, onCopy, overflow = 'hide', text }: { collapseLabel?: string; copyLabel?: string; expandLabel?: string; lines?: number; onCopy?: () => void; overflow?: TextDisplayOverflow; text: string }) {
  const { i18n } = useTranslation()
  const contentRef = useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [hasOverflow, setHasOverflow] = useState(false)
  const visibleLines = lines === undefined ? undefined : Math.max(1, Math.floor(lines))
  const isClamped = visibleLines !== undefined && !expanded
  const canToggle = overflow === 'expand' && (hasOverflow || expanded)
  const expandText = `${expandLabel} (${formatNumber(text.length, i18n.language)} characters)`

  useEffect(() => setExpanded(false), [lines, overflow, text])

  useEffect(() => {
    if (overflow !== 'expand' || !isClamped) {
      setHasOverflow(false)
      return
    }
    const content = contentRef.current
    if (!content) return
    const measure = () => setHasOverflow(content.scrollHeight > content.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(content)
    return () => observer.disconnect()
  }, [isClamped, overflow, text])

  const copy = async () => {
    if (!navigator.clipboard) return
    await navigator.clipboard.writeText(text)
    onCopy?.()
  }

  return <section className="text-display">
    <button aria-label={copyLabel} className="text-display__copy" onClick={() => void copy()} title={copyLabel} type="button"><img alt="" src="/asset/copy.svg" /></button>
    <p className={`text-display__content${isClamped ? ' is-clamped' : ''}`} ref={contentRef} style={isClamped ? { '--text-display-lines': `${visibleLines}` } as CSSProperties : undefined}>{text}</p>
    {canToggle && <button className="text-display__expand" onClick={() => setExpanded((current) => !current)} type="button">{expanded ? collapseLabel : expandText}</button>}
  </section>
}
