import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './button'

export function LocalFileActions({
  displayPath,
  onReveal,
  title,
}: {
  displayPath: string
  onReveal: () => void
  title: string
}) {
  const { t } = useTranslation()
  const pathRef = useRef<HTMLButtonElement>(null)
  const [isTruncated, setTruncated] = useState(false)

  useEffect(() => {
    const path = pathRef.current
    if (!path) return
    // 仅溢出时显示字面量 ...，完整路径仍可通过 title 查看。 / Show literal ... only on overflow; title still exposes the full path.
    const update = () => setTruncated(path.scrollWidth > path.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(path)
    return () => observer.disconnect()
  }, [displayPath])

  return (
    <span className={`local-file-actions${isTruncated ? ' is-truncated' : ''}`}>
      <Button aria-label={t('localFileActions.reveal')} className="local-file-action-button" onClick={onReveal} title={t('localFileActions.reveal')} variant="text">
        <img alt="" src="/asset/icon/folder-open.svg" />
      </Button>
      <Button aria-label={t('localFileActions.reveal')} className="local-file-path" onClick={onReveal} ref={pathRef} title={title} variant="text">
        {displayPath}
      </Button>
      {isTruncated && <span aria-hidden="true" className="local-file-ellipsis">...</span>}
    </span>
  )
}
