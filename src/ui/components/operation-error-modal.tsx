import { formatPath } from '../format-path'
import { useTranslation } from 'react-i18next'
import { isDevelopmentDiagnostics } from '../../app/development-diagnostics'
import type { AppError } from '../../contracts/app-error'
import { Button } from './button'
import { Modal } from './modal'

export function OperationErrorModal({ error, onClose }: { error: AppError, onClose: () => void }) {
  const { t } = useTranslation()
  const path = typeof error.params.path === 'string' ? error.params.path : null

  return <Modal
    className="modal--notice modal-operation-error"
    footer={<Button onClick={onClose}>{t('operationError.close')}</Button>}
    title={<><img alt="" src="/asset/circle-alert.svg" />{t('operationError.title')}</>}
    titleId="operation-error-title"
  >
    <p>{t(`errors.${error.code}`)}</p>
    {path && <code className="modal-operation-error__path">{formatPath(path)}</code>}
    {isDevelopmentDiagnostics && error.diagnostic && <pre className="modal-operation-error__diagnostic">[{error.code}] {error.diagnostic}</pre>}
  </Modal>
}
