import { useTranslation } from 'react-i18next'
import type { MissingUserPlugin } from '../../../contracts/missing-user-plugins'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'

export function MissingPluginDialog({ plugins, busy, onChoose }: { plugins: MissingUserPlugin[]; busy: boolean; onChoose: (choice: 'never' | 'later' | 'add') => void }) {
  const { t } = useTranslation()
  return <ActionDialog title={t('userPlugins.addTitle')} busy={busy} onClose={() => onChoose('later')} footer={<>
    <Button variant="text" disabled={busy} onClick={() => onChoose('never')}>{t('userPlugins.never')}</Button>
    <Button variant="secondary" disabled={busy} onClick={() => onChoose('later')}>{t('userPlugins.notNow')}</Button>
    <Button disabled={busy} onClick={() => onChoose('add')}>{t('userPlugins.add')}</Button>
  </>}>
    <div className="missing-plugin-dialog__names">{plugins.map(plugin => <div key={plugin.identifier} title={plugin.identifier}>[ {plugin.name} ]</div>)}</div>
    <ul className="missing-plugin-dialog__points"><li>{t('userPlugins.addDescription')}</li><li>{t('userPlugins.switchDescription')}</li></ul>
  </ActionDialog>
}
