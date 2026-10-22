import { FieldError } from '../../components/field-error'
import { useId, useRef, useState } from 'react'
import type { LibraryBrowserItem } from '../../../application/library-browser'
import { nextSkillCopyName, skillCopyNameError } from '../../../application/skill-copy'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { SkillCopyResult } from '../../../contracts/skill-copy'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'
import { FormField, Input } from '../../components/form-controls'
import { useTranslation } from 'react-i18next'
export function SkillCopyDialog({ resource, items, copy, onClose, onCreated }: { resource: LibraryBrowserItem; items: readonly LibraryBrowserItem[]; copy: (resource: LibraryBrowserItem, name: string) => Promise<GatewayResult<SkillCopyResult>>; onClose: () => void; onCreated: (result: SkillCopyResult) => void }) {
  const { t } = useTranslation()
  const errorId = useId()
  const [name, setName] = useState(() => nextSkillCopyName(resource.name, items))
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>()
  const saving = useRef(false)
  const validation = skillCopyNameError(name, items)
  const submit = async () => {
    if (saving.current || validation) return
    saving.current = true; setBusy(true); setError(undefined)
    try {
      const result = await copy(resource, name)
      if (result.ok) onCreated(result.value)
      else setError(t(`skillCopy.${String(result.error.params.reason)}`, { defaultValue: t('skillCopy.createFailedWithCode', { code: result.error.code }) }))
    } catch { setError(t('skillCopy.createFailed')) }
    finally { saving.current = false; setBusy(false) }
  }
  return <ActionDialog title={t('skillCopy.title')} busy={busy} onClose={onClose} footer={<><Button variant="secondary" disabled={busy} onClick={onClose}>{t('skillCopy.cancel')}</Button><Button disabled={busy || Boolean(validation)} onClick={() => void submit()}>{busy ? t('skillCopy.creating') : t('skillCopy.create')}</Button></>}>
    <FormField className="skill-copy-name" label={t('skillCopy.name')}><Input autoComplete="off" value={name} disabled={busy} maxLength={128} aria-invalid={Boolean(validation)} aria-describedby={errorId} onChange={event => { setName(event.target.value); setError(undefined) }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void submit() } }} /></FormField>
    <FieldError id={errorId} message={validation ?? error} />
  </ActionDialog>
}
