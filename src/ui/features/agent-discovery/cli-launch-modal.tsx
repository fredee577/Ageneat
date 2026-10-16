import { IconButton } from '../../components/icon-button'
import { useTranslation } from 'react-i18next'
import type { cliLaunchWarnings } from '../../../application/find-installed-agents'
import { Modal } from '../../components/modal'
import { Button } from '../../components/button'
import { TextDisplay } from '../../components/text-display'
import { StatusToast, useStatusToast } from '../../components/status-toast'

export function CliLaunchModal({ warnings, onClose, onRecheck }: { onRecheck?: () => void; warnings: ReturnType<typeof cliLaunchWarnings>; onClose: () => void }) {
  const { t } = useTranslation()
  const { notification, showToast, dismissToast } = useStatusToast()
  const name = (id: string) => t(`initialization.agents.${id}`)
  const onCopy = () => showToast(t('session.copied'), 'success')
  return <Modal className="cli-launch-modal" title={<>{t('initialization.cliLaunch.title')}<IconButton className="cli-launch-modal__close" iconSrc={new URL('../../../../asset/x.svg', import.meta.url).href} label={t('operationError.close')} onClick={onClose} /></>} titleId="cli-launch-title" footer={onRecheck ? <Button onClick={onRecheck}>{t('agentsPage.recheckCommand')}</Button> : <Button onClick={onClose}>{t('initialization.cliLaunch.confirm')}</Button>}>
    <StatusToast notification={notification} onDismiss={dismissToast} />
    {warnings.map(warning => {
      const agent = name(warning.agentId)
      const reason = t(`initialization.cliLaunch.status.${warning.launch.status}`)
      const prompt = t('initialization.cliLaunch.prompt', { agent, command: warning.launch.command, path: warning.executablePath ?? t('initialization.discovery.notFound'), commandPath: warning.launch.commandPath ?? t('initialization.discovery.notFound'), reason })
      return <section className="cli-launch-modal__agent" key={warning.agentId}>
        <h3 className="cli-launch-modal__error">{t('initialization.cliLaunch.failure', { agent, command: warning.launch.command })}</h3>
        {!onRecheck && <div className="cli-launch-modal__solution"><strong>{t('initialization.cliLaunch.solutionA')}</strong><p>{t('initialization.cliLaunch.repairLater', { agent })}</p></div>}
        <div className="cli-launch-modal__solution">{!onRecheck && <strong>{t('initialization.cliLaunch.solutionB')}</strong>}<p>{t('initialization.cliLaunch.askAgent')}</p></div>
        <TextDisplay text={prompt} copyLabel={t('initialization.cliLaunch.copyPrompt', { agent })} onCopy={onCopy} />
        {warning.fallbackCommand && <div className="cli-launch-modal__fallback"><p>{t('initialization.cliLaunch.fallback', { agent })}</p><TextDisplay text={warning.fallbackCommand} copyLabel={t('initialization.cliLaunch.copyFallback', { agent })} onCopy={onCopy} /></div>}
      </section>
    })}
  </Modal>
}
