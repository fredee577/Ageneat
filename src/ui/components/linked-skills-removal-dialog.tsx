import { formatPath } from '../format-path'
import { useTranslation } from 'react-i18next'
import { ActionDialog } from './action-dialog'
import { Button } from './button'

export function LinkedSkillsRemovalDialog({ groups, onCancel, onConfirm }: { groups: { name: string; paths: string[] }[]; onCancel: () => void; onConfirm: () => void }) {
  const { t } = useTranslation()
  return <ActionDialog title={t('sharedSkills.removeLinksTitle')} onClose={onCancel} footer={<><Button variant="secondary" onClick={onCancel}>{t('newProject.cancel')}</Button><Button onClick={onConfirm}>{t('projectWrite.folderErrorConfirm')}</Button></>}>
    {groups.map(group => <div key={group.name}><p>{t('sharedSkills.removeLinksDescription', { name: group.name })}</p><ul>{group.paths.map(path => <li key={path}><code>{formatPath(path)}</code></li>)}</ul></div>)}
  </ActionDialog>
}
