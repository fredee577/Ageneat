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

  return (
    <span className="local-file-actions">
      <Button aria-label={t('localFileActions.reveal')} className="local-file-action-button" onClick={onReveal} title={t('localFileActions.reveal')} variant="text">
        <img alt="" src="/asset/icon/folder-open.svg" />
      </Button>
      <Button aria-label={t('localFileActions.reveal')} className="local-file-path" onClick={onReveal} title={title} variant="text">
        {displayPath}
      </Button>
    </span>
  )
}
