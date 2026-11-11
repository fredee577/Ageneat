import { FieldError } from '../../components/field-error'
import { useId, useRef, useState } from 'react'
import type { LibraryBrowserItem } from '../../../application/library-browser'
import { nextResourceCopyName, resourceCopyNameError } from '../../../application/resource-copy'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { ResourceCopyResult } from '../../../contracts/resource-copy'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'
import { FormField, Input } from '../../components/form-controls'
import { useTranslation } from 'react-i18next'
export function ResourceCopyDialog({ resource, items, copy, onClose, onCreated }: { resource: LibraryBrowserItem; items: readonly LibraryBrowserItem[]; copy: (resource: LibraryBrowserItem, name: string) => Promise<GatewayResult<ResourceCopyResult>>; onClose: () => void; onCreated: (result: ResourceCopyResult) => void }) {
  const { t } = useTranslation()
  const errorId = useId()
  const [name, setName] = useState(() => nextResourceCopyName(resource.name, items, resource.kind === 'mcp' ? 'mcp' : 'skill'))
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>()
  const saving = useRef(false)
  const validation = resourceCopyNameError(name, items, resource.kind === 'mcp' ? 'mcp' : 'skill')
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
  return <ActionDialog title={t('skillCopy.title', { kind: t(`newProject.categories.${resource.kind === 'mcp' ? 'mcp' : 'skill'}`) })} busy={busy} onClose={onClose} footer={<><Button variant="secondary" disabled={busy} onClick={onClose}>{t('skillCopy.cancel')}</Button><Button disabled={busy || Boolean(validation)} onClick={() => void submit()}>{busy ? t('skillCopy.creating') : t('skillCopy.create')}</Button></>}>
    <FormField className="skill-copy-name" label={t('skillCopy.name', { kind: t(`newProject.categories.${resource.kind === 'mcp' ? 'mcp' : 'skill'}`) })}><Input autoComplete="off" value={name} disabled={busy} maxLength={128} aria-invalid={Boolean(validation)} aria-describedby={errorId} onChange={event => { setName(event.target.value); setError(undefined) }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void submit() } }} /></FormField>
    <FieldError id={errorId} message={validation ?? error} />
  </ActionDialog>
}
