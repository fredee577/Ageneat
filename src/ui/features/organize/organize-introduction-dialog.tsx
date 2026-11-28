import { Trans, useTranslation } from 'react-i18next'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'

export function OrganizeIntroductionDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const key = 'organizeStages.introduction'
  return <ActionDialog className="organize-introduction" title={t(`${key}.title`)} onClose={onClose} closeOnBackdrop={false} footer={<Button onClick={onClose}>{t(`${key}.confirm`)}</Button>}>
    <table className="organize-introduction__table">
      <thead><tr>{['resource', 'source', 'library'].map(column => <th key={column} scope="col">{t(`${key}.${column}`)}</th>)}</tr></thead>
      <tbody>{['instruction', 'skill', 'plugin', 'mcp'].map(kind => <tr key={kind}>
        <th scope="row">{t(`${key}.rows.${kind}.name`)}</th>
        <td>{t(`${key}.rows.${kind}.source`)}</td>
        <td>{t(`${key}.rows.${kind}.library`)}</td>
      </tr>)}</tbody>
    </table>
    <p><strong>{t(`${key}.readOnlyLabel`)}</strong>{t(`${key}.readOnly`)}</p>
    <div className="organize-introduction__preset"><p>{t(`${key}.presetLabel`)} <strong>{t(`${key}.presetTag`)}</strong><Trans i18nKey={`${key}.presetSuffix`} components={{ highlight: <span className="organize-introduction__highlight" /> }} /></p></div>
  </ActionDialog>
}
