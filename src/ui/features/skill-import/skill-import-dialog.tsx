import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { SkillImportTask, needsSkillImportCloseConfirmation, selectable, importable, importError, type SkillImportServices } from '../../../application/skill-import'
import { ActionDialog } from '../../components/action-dialog'
import { CloseButton } from '../../components/close-button'
import { Button } from '../../components/button'
import { Checkbox, Input } from '../../components/form-controls'
import { Tag, TagAddButton } from '../../components/tag'
import { HoverInfo } from '../../components/hover-info'
import { TagPicker } from '../../components/tag-picker'
import { formatFileSize } from '../../formatters/file-size'

export function SkillImportDialog({ services, onClose, onImported }: { services: SkillImportServices; onClose: () => void; onImported: () => void }) {
  const { t } = useTranslation()
  const [task] = useState(() => new SkillImportTask(services))
  useEffect(() => () => { void task.clear() }, [task])
  const state = useSyncExternalStore(task.subscribe, task.snapshot)
  const [libraryTags, setLibraryTags] = useState<string[]>([])
  useEffect(() => { let active = true; void services.availableTags().then(tags => { if (active) setLibraryTags(tags) }).catch(() => {}); return () => { active = false } }, [services])
  const [githubUrl, setGithubUrl] = useState('')
  const [npxInput, setNpxInput] = useState('')
  const [dragging, setDragging] = useState(false)
  const [picker, setPicker] = useState(false)
  const [confirm, setConfirm] = useState<'close' | 'clear' | null>(null)
  const [tagTarget, setTagTarget] = useState<string | null>(null)
  const [renameTarget, setRenameTarget] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const [uiError, setUiError] = useState<string | null>(null)
  const dismissErrors = () => { setUiError(null); task.dismissError() }
  const drop = useRef<HTMLDivElement>(null)
  const busy = state.busy || state.cancelling || picker
  const canDrop = useRef(false); canDrop.current = (!state.mode || state.mode === 'local') && !busy && !confirm && !tagTarget && !renameTarget
  useEffect(() => {
    let active = true; let unlisten: (() => void) | undefined
    void services.listenDrop(event => {
      if (!active) return
      const bounds = drop.current?.getBoundingClientRect()
      const inside = canDrop.current && bounds && event.x !== undefined && event.y !== undefined && event.x >= bounds.left && event.x <= bounds.right && event.y >= bounds.top && event.y <= bounds.bottom
      if (inside && (event.type === 'enter' || event.type === 'drop')) { setUiError(null); task.dismissError() }
      if (event.type === 'leave') setDragging(false)
      else if (event.type === 'drop') { setDragging(false); if (inside && event.paths?.length) void task.add(event.paths) }
      else setDragging(Boolean(inside))
    }).then(stop => { if (active) unlisten = stop; else stop() }).catch(() => { if (active) setUiError(t('skillImport.dragUnavailable')) })
    return () => { active = false; unlisten?.() }
  }, [services, task, t])
  const choose = async (kind: 'folder' | 'zip') => {
    if (busy) return
    setPicker(true); setUiError(null)
    let paths: string[]
    try { paths = await services.choose(kind) } catch (e) { setUiError(importError(e)); return } finally { setPicker(false) }
    await task.add(paths)
  }
  const close = () => { if (picker || tagTarget || renameTarget || state.cancelling) return; if (needsSkillImportCloseConfirmation(state)) setConfirm('close'); else if (state.mode) void clear(true); else onClose() }
  const clear = async (closing: boolean) => { if (await task.clear()) { setConfirm(null); setUiError(null); if (closing) onClose() } }
  const selected = state.rows.filter(row => row.selected && selectable(row))
  const selectedImports = selected.filter(importable)
  const available = state.rows.filter(selectable)
  const tags = [...new Set([...libraryTags, ...state.rows.flatMap(row => row.tags)])]
  const tagRow = state.rows.find(row => row.id === tagTarget)
  const reason = (value: string) => t(`skillImport.errors.${value}`, { defaultValue: value })
  return createPortal(<>
    <ActionDialog className="modal-skill-import" title={<><span>{t('skillImport.title')}</span><CloseButton placement="dialog" label={t('operationError.close')} disabled={state.cancelling || picker} onClick={close} /></>} footer={null} initialFocus="container" onClose={close} closeOnBackdrop>
      <div className="skill-import-layout" onClickCapture={dismissErrors} onKeyDownCapture={dismissErrors} onChangeCapture={dismissErrors}>
        <div className="skill-import-sources">
          <div ref={drop} className={`skill-import-local skill-import-panel${state.mode === 'local' ? ' is-active' : ''}${(state.mode && state.mode !== 'local') ? ' is-disabled' : ''}${dragging ? ' is-dragging' : ''}`} aria-busy={state.busy}>
            <h3>{t('skillImport.local')}</h3>
            <div className="skill-import-drop-content"><p aria-live="polite">{dragging && <span className="modal-import-download-icon" aria-hidden="true" />}{dragging ? t('skillImport.dropActive') : t('skillImport.drop')}</p><span>{t('skillImport.or')}</span><div className="skill-import-choose"><Button disabled={busy || Boolean(state.mode && state.mode !== 'local')} onClick={() => void choose('folder')}>{t('skillImport.chooseFolders')}</Button><Button disabled={busy || Boolean(state.mode && state.mode !== 'local')} variant="secondary" onClick={() => void choose('zip')}>{t('skillImport.chooseZip')}</Button></div>{uiError && <p className="skill-import-error" role="alert">{reason(uiError)}</p>}</div>
          </div>
          <fieldset className={`skill-import-remote skill-import-panel${(state.mode && state.mode !== 'github') ? ' is-disabled' : ''}${state.mode === 'github' ? ' is-active' : ''}`} disabled={Boolean(state.mode && state.mode !== 'github')}>
            <div className="skill-import-source-title"><h3>{t('skillImport.github')}</h3></div>
            <div className="skill-import-source-input"><Input density="compact" aria-label={t('skillImport.github')} placeholder="https://github.com/owner/repo" value={githubUrl} disabled={busy} onChange={event => setGithubUrl(event.target.value)} /><Button disabled={busy || !githubUrl.trim() || !services.prepareGithub} onClick={() => void task.addGithub(githubUrl)}>{t('skillImport.add')}</Button></div><small className={`skill-import-guide${state.mode === 'github' ? '' : ' is-hidden'}`} aria-hidden={state.mode !== 'github'}>{t('skillImport.githubHint').split(/(step\d+\.)/).map((part, index) => /^step\d+\.$/.test(part) ? <span className="skill-import-guide-step" key={index}>{part}</span> : part)}</small>
          </fieldset>
          <fieldset className={`skill-import-remote skill-import-panel${state.mode && state.mode !== 'npx' ? ' is-disabled' : ''}${state.mode === 'npx' ? ' is-active' : ''}`} disabled={Boolean(state.mode && state.mode !== 'npx')}>
            <div className="skill-import-source-title"><h3>{t('skillImport.npx')}</h3></div>
            <div className="skill-import-source-input"><Input density="compact" aria-label={t('skillImport.npx')} placeholder="npx skills add …" value={npxInput} onChange={event => setNpxInput(event.target.value)} disabled={busy} /><Button disabled={busy || !npxInput.trim() || !services.prepareNpx} onClick={() => void task.addNpx(npxInput)}>{t('skillImport.add')}</Button></div><small className={`skill-import-guide${state.mode === 'npx' ? '' : ' is-hidden'}`} aria-hidden={state.mode !== 'npx'}>{t('skillImport.npxHint').split(/(step\d+\.)/).map((part, index) => /^step\d+\.$/.test(part) ? <span className="skill-import-guide-step" key={index}>{part}</span> : part)}</small>
          </fieldset>
        </div>
        <section className={`skill-import-list skill-import-panel${Boolean(state.mode) ? ' is-active' : ''}`} aria-label={t('skillImport.list')}>
          <div className="skill-import-table-scroll"><table><thead><tr><th><Checkbox aria-label={t('skillImport.selectAll')} disabled={busy || !available.length} checked={available.length > 0 && selected.length === available.length} onChange={e => task.select('*', e.target.checked)} /></th><th>{t('skillImport.name')}</th><th>{t('skillImport.tags')}</th><th>{t('skillImport.from')}</th><th>{t('skillImport.status')}</th></tr></thead><tbody>
            {state.rows.map(row => <tr key={row.id} className={!selectable(row) && row.status !== 'nameConflict' && row.status !== 'importing' ? 'is-muted' : undefined}>
              <td>{!['alreadyInLibrary', 'imported'].includes(row.status) && <Checkbox aria-label={t('skillImport.select', { name: row.name })} checked={row.selected} disabled={busy || !selectable(row)} onChange={e => task.select(row.id, e.target.checked)} />}</td>
              <td><span title={row.description}>{row.name}</span>{row.sizeBytes != null && <span className="skill-import-name-size"> · {formatFileSize(row.sizeBytes)}</span>}{row.status === 'nameConflict' && <div className="skill-import-conflict-actions"><button type="button" disabled={busy} className="skill-import-rename" onClick={() => { setName(row.name); setRenameTarget(row.id); setNameError(null) }}>{t('skillImport.rename')}</button>{row.replacementChecksum && <button type="button" className="skill-import-rename" disabled={busy} onClick={() => task.replace(row.id)}>{t('skillImport.replace')}</button>}</div>}</td>
              <td><div className="modal-import-tags">{row.tags.map(tag => <Tag key={tag} label={tag} selected size="small" disabled={busy || !['ready', 'failed', 'nameConflict'].includes(row.status)} removeLabel={t('libraryDetail.removeTag', { tag })} onRemove={() => task.tags(row.id, row.tags.filter(value => value !== tag))} />)}{!['imported', 'invalid', 'duplicate', 'alreadyInLibrary'].includes(row.status) && <TagAddButton label={t('skillImport.tags')} disabled={busy} onClick={() => setTagTarget(row.id)} />}</div></td>
              <td><span title={row.source}>{row.origin === 'github' ? 'GitHub' : row.origin === 'npx' ? 'npx' : t('skillImport.localSource')}</span></td><td>{row.status === 'nameConflict' ? <HoverInfo fitViewport content={t(row.conflictSource === 'batch' ? 'skillImport.batchConflictHint' : 'skillImport.libraryConflictHint', { name: row.name })}><span className="skill-import-status--conflict" tabIndex={0}>{t('skillImport.states.nameConflict')}</span></HoverInfo> : <span className={row.status === 'imported' ? 'skill-import-status--imported' : undefined}>{row.replace && row.status === 'ready' ? t('skillImport.replace') : t(`skillImport.states.${row.status}`)}</span>}{row.reason && <small className="skill-import-row-error">{reason(row.reason)}</small>}</td>
            </tr>)}
          </tbody></table></div>
          {state.error && <p className="skill-import-error" role="alert">{reason(state.error)}</p>}
          <footer className="skill-import-footer"><span role="status" aria-live="polite">{state.busy && !state.cancelling && <span className="modal-import-spinner" aria-hidden="true" />}{state.cancelling ? t('skillImport.cancelling') : state.busy ? (state.progress ? `${t(`skillImport.phases.${state.progress.phase ?? 'downloading'}`)}${['downloading', 'cloning'].includes(state.progress.phase ?? 'downloading') ? ` ${state.progress.downloadedBytes ? (state.progress.downloadedBytes / 1048576).toFixed(2) : '0'}${state.progress.totalBytes != null ? ` / ${(state.progress.totalBytes / 1048576).toFixed(2)}` : ''} MB${state.progress.bytesPerSecond != null ? ` · ${formatFileSize(state.progress.bytesPerSecond)}/s` : ''}` : ''}…` : t('skillImport.processing')) : state.rows.length ? t('skillImport.summary', { selected: selected.length, imported: state.rows.filter(row => row.status === 'imported').length }) : ''}</span>{Boolean(state.mode) && <Button variant="secondary" disabled={state.cancelling || picker} onClick={() => setConfirm('clear')}>{t('skillImport.clear')}</Button>}<Button disabled={busy || !selectedImports.length} onClick={() => void task.importSelected().then(() => { if (task.snapshot().rows.some(row => row.status === 'imported')) onImported() })}><span className="modal-import-download-icon" aria-hidden="true" />{t('skillImport.import')}</Button></footer>
        </section>
      </div>
    </ActionDialog>
    {confirm && <ActionDialog initialFocus={confirm === 'close' ? 'container' : 'first'} title={t(confirm === 'close' ? 'skillImport.closeTitle' : 'skillImport.discardTitle')} onClose={() => { if (!state.cancelling) setConfirm(null) }} busy={state.cancelling} footer={<><Button variant="secondary" disabled={state.cancelling} onClick={() => setConfirm(null)}>{t(confirm === 'close' ? 'skillImport.keepWorking' : 'skillImport.keep')}</Button><Button disabled={state.cancelling} onClick={() => void clear(confirm === 'close')}>{t(confirm === 'close' ? 'skillImport.close' : 'skillImport.discard')}</Button></>}><p>{t(confirm === 'close' ? 'skillImport.closeBody' : 'skillImport.discardBody')}</p></ActionDialog>}
    {renameTarget && <ActionDialog title={t('skillImport.rename')} onClose={() => setRenameTarget(null)} footer={<Button onClick={() => { const error = task.rename(renameTarget, name); if (error) setNameError(reason(error)); else setRenameTarget(null) }}>{t('skillImport.apply')}</Button>}><Input density="compact" aria-label={t('skillImport.name')} value={name} onChange={e => setName(e.target.value)} />{nameError && <p role="alert">{nameError}</p>}</ActionDialog>}
    {tagRow && <TagPicker availableTags={tags} selectedTags={tagRow.tags} onApply={tags => task.tags(tagRow.id, tags)} onClose={() => setTagTarget(null)} />}
  </>, document.body)
}
