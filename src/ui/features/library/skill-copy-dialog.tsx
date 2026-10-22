import { FieldError } from '../../components/field-error'
import { useId, useRef, useState } from 'react'
import type { LibraryBrowserItem } from '../../../application/library-browser'
import { nextSkillCopyName, skillCopyNameError } from '../../../application/skill-copy'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { SkillCopyResult } from '../../../contracts/skill-copy'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'
import { FormField, Input } from '../../components/form-controls'
const reasons: Record<string, string> = {
  resourceConflict: 'A Skill with this name already exists.', readOnlyResource: 'Protected resources cannot be copied.',
  readFailed: 'Could not read the source Skill.', writeFailed: 'Could not write the new Skill.',
  invalidSkill: 'SKILL.md must contain a valid frontmatter name.', unsafePath: 'The Skill contains an unsafe or circular link.',
  sourceChanged: 'The source Skill changed while copying. Try again.', tooLarge: 'The Skill exceeds the copy limit (64 MB, 10,000 entries, or 64 nested directories).',
}
export function SkillCopyDialog({ resource, items, copy, onClose, onCreated }: { resource: LibraryBrowserItem; items: readonly LibraryBrowserItem[]; copy: (resource: LibraryBrowserItem, name: string) => Promise<GatewayResult<SkillCopyResult>>; onClose: () => void; onCreated: (result: SkillCopyResult) => void }) {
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
      else setError(reasons[String(result.error.params.reason)] ?? `Could not create copy (${result.error.code}).`)
    } catch { setError('Could not create copy. Please try again.') }
    finally { saving.current = false; setBusy(false) }
  }
  return <ActionDialog title="Create New Skill copy" busy={busy} onClose={onClose} footer={<><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy || Boolean(validation)} onClick={() => void submit()}>{busy ? 'Creating…' : 'Create'}</Button></>}>
    <FormField className="skill-copy-name" label="input new skill name"><Input autoComplete="off" value={name} disabled={busy} maxLength={128} aria-invalid={Boolean(validation)} aria-describedby={errorId} onChange={event => { setName(event.target.value); setError(undefined) }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void submit() } }} /></FormField>
    <FieldError id={errorId} message={validation ?? error} />
  </ActionDialog>
}
