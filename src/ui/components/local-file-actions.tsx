import { useTranslation } from 'react-i18next'
import { formatPath } from '../format-path'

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
      <button aria-label={t('localFileActions.reveal')} className="local-file-action-button" onClick={onReveal} title={t('localFileActions.reveal')} type="button">
        <img alt="" src="/asset/folder-open.svg" />
      </button>
      <button aria-label={t('localFileActions.reveal')} className="local-file-path" onClick={onReveal} title={formatPath(title)} type="button">
        {formatPath(displayPath)}
      </button>
    </span>
  )
}
