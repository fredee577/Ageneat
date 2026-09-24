import { useTranslation } from 'react-i18next'

export function FailureCount({ count }: { count: number }) {
  const { t } = useTranslation()
  return count > 0 ? <span className="failure-count" aria-label={t('organizeIssues.failureCount', { count })}>{count}</span> : null
}
