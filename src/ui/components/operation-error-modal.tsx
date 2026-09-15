import { useTranslation } from 'react-i18next'
import { isDevelopmentDiagnostics } from '../../app/development-diagnostics'
import type { AppError } from '../../contracts/app-error'
import { Button } from './button'
import { Modal } from './modal'

export function OperationErrorModal({ error, onClose }: { error: AppError, onClose: () => void }) {
  const { t } = useTranslation()
  const path = typeof error.params.path === 'string' ? error.params.path : null

  return <Modal
    className="initialization-recovery-confirm operation-error-modal"
    footer={<Button onClick={onClose}>{t('operationError.close')}</Button>}
    title={<><img alt="" src="/asset/icon/circle-alert.svg" />{t('operationError.title')}</>}
    titleId="operation-error-title"
  >
    <p>{t(`errors.${error.code}`)}</p>
    {path && <code className="operation-error-modal__path">{path}</code>}
    {isDevelopmentDiagnostics && error.diagnostic && <pre className="operation-error-modal__diagnostic">[{error.code}] {error.diagnostic}</pre>}
  </Modal>
}
