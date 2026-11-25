import { formatPath } from '../../format-path'
import { useTranslation } from 'react-i18next'
import type { OrganizeIssue, OrganizeItemOutcome } from '../../../contracts/organize-report'
import { Modal } from '../../components/modal'
import { Button } from '../../components/button'

export function OrganizeIssuesModal({ issues, outcomes, blocked, onClose }: {
  issues: readonly OrganizeIssue[]
  outcomes: readonly OrganizeItemOutcome[]
  blocked: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const skipped = outcomes.filter((item) => item.status === 'skipped')
  return <Modal title={t('organizeIssues.title')} titleId="organize-issues-title" className="modal-organize-issues"
    footer={<Button onClick={onClose}>{t('operationError.close')}</Button>}>
    <p>{t(blocked ? 'organizeIssues.blocked' : 'organizeIssues.finished')}</p>
    <ul className="organize-issues-list">
      {issues.map((issue, index) => <li key={`${issue.itemId ?? issue.operation}:${index}`}>
        <strong>{[issue.agentId ? t(`backup.agents.${issue.agentId}`) : t('organizeIssues.shared'), issue.kind ? t(`organizeStages.${issue.kind}`) : null, issue.name].filter(Boolean).join(' / ')}</strong>
        <p>{t(`organizeIssues.phases.${issue.phase}`)} · {t(`organizeIssues.operations.${issue.operation}`, { defaultValue: issue.operation })}</p>
        {issue.sourcePath && <code>{formatPath(issue.sourcePath)}</code>}
        {issue.targetPath && issue.targetPath !== issue.sourcePath && <code>{formatPath(issue.targetPath)}</code>}
        <p>{typeof issue.error.params.reason === 'string'
          ? t(`organizeIssues.reasons.${issue.error.params.reason}`, { defaultValue: t(`errors.${issue.error.code}`) })
          : t(`errors.${issue.error.code}`)}</p>
        <p>{t(`organizeIssues.effects.${issue.effect}`)}</p>
      </li>)}
    </ul>
    {skipped.length > 0 && <><p>{t('organizeIssues.skipped')}</p><ul>{skipped.map((item) => <li key={item.itemId}>{t(`backup.agents.${item.agentId}`)} / {t(`organizeStages.${item.kind}`)} / <code>{formatPath(item.sourcePath)}</code></li>)}</ul></>}
  </Modal>
}
