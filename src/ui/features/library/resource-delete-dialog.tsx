import { formatPath } from '../../format-path'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ResourceDeleteServices } from '../../../application/library-resource-delete'
import type { ResourceDeletePreview } from '../../../contracts/resource-delete'
import type { AppError } from '../../../contracts/app-error'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'
import { Checkbox } from '../../components/form-controls'
import { HoverInfo } from '../../components/hover-info'

export function ResourceDeleteDialog({ missingPlugin = false, beforeRemove, resourceId, name, services, onClose, onDeleted, onArchive }: { missingPlugin?: boolean; beforeRemove?: () => Promise<boolean>; resourceId: string; name: string; services: ResourceDeleteServices; onClose: () => void; onDeleted: () => void; onArchive?: () => Promise<boolean> }) {
  const { t } = useTranslation()
  const mcp = resourceId.startsWith('mcp/')
  const plugin = resourceId.startsWith('plugin/')
  const [preview, setPreview] = useState<ResourceDeletePreview | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [loading, setLoading] = useState(true)
  const [ignoreAutoImport, setIgnoreAutoImport] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    setLoading(true); setPreview(null); setError(null)
    void services.prepare(resourceId).then(result => {
      if (active) { if (result.ok) setPreview(result.value); else setError(result.error) }
    }).catch(() => { if (active) setError({ code: 'operationFailed', params: {} }) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [resourceId, services, revision])
  const remove = async () => {
    if (!preview || pending.current) return
    pending.current = true; setBusy(true); setError(null)
    try {
      if (beforeRemove && !await beforeRemove()) return
      const result = await services.remove({ resourceId: preview.resourceId, checksum: preview.checksum, ignoreAutoImport: ignoreAutoImport ?? Boolean(preview.readOnly && (mcp || plugin)) })
      if (result.ok) onDeleted()
      else { setError(result.error); setPreview(null) }
    } catch { setError({ code: 'operationFailed', params: {} }); setPreview(null) }
    finally { pending.current = false; setBusy(false) }
  }
  const archive = async () => {
    if (!onArchive || pending.current) return
    pending.current = true; setBusy(true)
    try { if (await onArchive()) onClose() } catch { setError({ code: 'operationFailed', params: {} }) } finally { pending.current = false; setBusy(false) }
  }
  return <ActionDialog initialFocus="container" className="modal-delete" modalClassName="modal--standard" title={t(missingPlugin ? 'missingPlugin.title' : 'libraryPage.deleteSkillTitle', { name })} busy={busy} onClose={onClose} footer={<>
    <label className="resource-delete-ignore"><Checkbox checked={ignoreAutoImport ?? Boolean(preview?.readOnly && (mcp || plugin))} disabled={busy || loading} onChange={event => setIgnoreAutoImport(event.target.checked)} />{t('libraryPage.skipAutoImports')}</label>
    <Button variant="secondary" disabled={busy} onClick={onClose}>{t(missingPlugin ? 'missingPlugin.keep' : 'projects.clearCancel')}</Button>
    {!missingPlugin && <Button variant="secondary" disabled={busy || !onArchive} onClick={() => void archive()}>{t('libraryPage.archive')}</Button>}
    <Button variant="danger" disabled={busy || loading || !preview} onClick={() => void remove()}>{t(missingPlugin ? 'missingPlugin.remove' : 'projects.clearDelete')}</Button>
  </>}>
    {missingPlugin && <p>{t('missingPlugin.description')}</p>}
    {preview?.readOnly ? <ul className="resource-delete-notes"><li>{t('libraryPage.deleteReadonlyRecord')}</li><li>{t('libraryPage.deleteReadonlyKeep')}</li></ul> : plugin ? <ul className="resource-delete-notes">
      <li>{t('libraryPage.deletePluginInfo')}</li>
      {preview?.items.some(item => item.scope === 'project' && item.item === 'entry') && <li>{t('libraryPage.deletePluginProjects')}</li>}
      {preview?.items.some(item => item.scope === 'preset' && item.item === 'reference') && <li>{t('libraryPage.deletePluginPresets', { name })}</li>}
    </ul> : <ul className="resource-delete-notes">{[1, ...(preview?.items.some(item => item.scope === 'preset' && item.item === 'reference') ? [2] : []), ...(preview?.items.some(item => item.item === 'copy' || item.item === 'link' || item.item === 'entry') ? [3] : []), 4].map(index => <li key={index}>{t(mcp && index === 3 ? 'libraryPage.deleteMcpEntryNote' : `libraryPage.deleteSkillNote${index}`, { name })}</li>)}</ul>}
    <h3 className="resource-delete-heading">{t('libraryPage.deleteSkillItems')}</h3>
    {loading ? <p role="status">{t('libraryPage.loading')}</p> : preview && <table className="resource-delete-table"><colgroup><col className="resource-delete-table__scope" /><col className="resource-delete-table__item" /><col /></colgroup><thead><tr>{['scope', 'item', 'path'].map(field => <th key={field}>{t(`libraryPage.deleteSkillColumn.${field}`)}</th>)}</tr></thead><tbody>{preview.items.map((item, index) => <tr key={`${item.path}:${index}`}><td>{t(`libraryPage.deleteSkillScope.${item.scope}`)}</td><td>{t(plugin && item.scope === 'library' ? 'libraryPage.deletePluginRecord' : plugin && item.item === 'entry' ? 'libraryPage.deletePluginEntry' : mcp && item.scope === 'library' ? 'libraryPage.deleteMcpResource' : `libraryPage.deleteSkillItem.${item.item}`)}</td><td><HoverInfo content={formatPath(item.path)} fitViewport><span className="resource-delete-path">{formatPath(item.path)}</span></HoverInfo></td></tr>)}</tbody></table>}
    {error && <div role="alert" className="resource-delete-error"><p>{t(error.params.reason === 'skillDeleteChanged' ? 'libraryPage.deleteSkillChanged' : error.params.reason === 'skillDeleteIncomplete' ? 'libraryPage.deleteSkillIncomplete' : 'libraryPage.deleteSkillFailed')}</p><Button variant="text" disabled={busy} onClick={() => setRevision(value => value + 1)}>{t('libraryPage.deleteSkillRefresh')}</Button></div>}
    {!missingPlugin && !preview?.readOnly && <p>{t(plugin ? 'libraryPage.deletePluginUninstallHint' : 'libraryPage.deleteSkillArchiveHint')}</p>}
  </ActionDialog>
}
