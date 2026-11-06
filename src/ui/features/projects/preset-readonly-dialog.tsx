import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PreparedPreset } from '../../../application/preset-workflow'
import type { ProjectLibraryServices } from '../../../application/project-library'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'

export function PresetReadonlyDialog({ prepared, remove, onDone }: { prepared: PreparedPreset; remove: ProjectLibraryServices['removeReadonlyPresetReferences']; onDone: (prepared: PreparedPreset) => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  const pending = useRef(false)
  const clean = async () => {
    if (!remove || !prepared.resource.checksum || pending.current) return
    pending.current = true; setBusy(true); setFailed(false)
    try {
      const result = await remove(prepared.resource.id, prepared.resource.checksum)
      if (!result.ok) { setFailed(true); return }
      onDone({ ...prepared, resource: result.value, skippedReadonly: [], catalog: { ...prepared.catalog, resources: prepared.catalog.resources.map(item => item.id === result.value.id ? result.value : item) } })
    } catch { setFailed(true) }
    finally { pending.current = false; setBusy(false) }
  }
  return <ActionDialog title={t('preset.readonlyTitle')} busy={busy} onClose={() => onDone(prepared)} footer={<><Button variant="secondary" disabled={busy} onClick={() => onDone(prepared)}>{t('preset.keepInPreset')}</Button><Button disabled={busy || !remove || !prepared.resource.checksum} onClick={() => void clean()}>{t('preset.removeReadonly')}</Button></>}>
    <p>{t('preset.readonlyPrompt')}</p><ul>{prepared.skippedReadonly?.map(item => <li key={item.id}>{item.name}</li>)}</ul>
    {!prepared.selection.length && <p>{t('preset.noApplicableResources')}</p>}
    {failed && <p role="alert">{t('preset.readonlyRemoveFailed')}</p>}
  </ActionDialog>
}
