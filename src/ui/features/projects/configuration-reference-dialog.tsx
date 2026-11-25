import { formatPath } from '../../format-path'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SkippedConfigurationResource } from '../../../application/configuration-resources'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'

export function ConfigurationReferenceDialog({ items, remove, onDismiss }: {
  items: SkippedConfigurationResource[]
  remove: (ids: string[]) => Promise<GatewayResult<void>>
  onDismiss: () => void
}) {
  const { t } = useTranslation()
  const [ignored, setIgnored] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const pending = useRef(false)
  const visible = items.filter(item => !ignored.includes(item.resourceId))
  const clean = async (id: string) => {
    if (pending.current) return
    pending.current = true; setBusy(true); setFailed(false)
    try { const result = await remove([id]); if (!result.ok) setFailed(true) }
    catch { setFailed(true) }
    finally { pending.current = false; setBusy(false) }
  }
  if (!visible.length) return null
  return <ActionDialog title={t('newProject.referenceErrors.title')} busy={busy} initialFocus="container" onClose={onDismiss} footer={null}>
    <p>{t('newProject.referenceErrors.description')}</p>
    <ul className="library-read-issues">{visible.map(item => <li key={item.resourceId}>
      <strong>{t(`newProject.categories.${item.kind}`, { defaultValue: item.kind })} · {item.name}</strong>
      <p>{item.resourceId}</p>
      <p><strong>{t('libraryReadErrors.reasonLabel')}</strong> {item.readReason
        ? t(`libraryReadErrors.${item.readReason}`, { field: item.field ?? '', defaultValue: t('newProject.referenceErrors.readFailed') })
        : t(`newProject.referenceErrors.${item.reason}`)}</p>
      {item.path && <p><strong>{t('libraryReadErrors.pathLabel')}</strong> {formatPath(item.path)}</p>}
      <div className="configuration-reference-actions">
        {item.reason !== 'readOnly' && <Button variant="secondary" disabled={busy} onClick={() => {
          setIgnored(current => [...current, item.resourceId])
          if (visible.length === 1) onDismiss()
        }}>{t('newProject.referenceErrors.ignore')}</Button>}
        <Button variant="secondary" disabled={busy} onClick={() => void clean(item.resourceId)}>{t('newProject.referenceErrors.remove')}</Button>
      </div>
    </li>)}</ul>
    {failed && <p role="alert">{t('newProject.referenceErrors.removeFailed')}</p>}
  </ActionDialog>
}
