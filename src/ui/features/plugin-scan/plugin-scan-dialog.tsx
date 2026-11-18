import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentId } from '../../../domain/agent'
import type { AgentConfig } from '../../../contracts/agent-config'
import type { PluginScanRow, PluginScanServices } from '../../../application/plugin-scan'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'
import { Checkbox } from '../../components/form-controls'
import { CloseButton } from '../../components/close-button'
import { Tag, TagAddButton } from '../../components/tag'
import { TagPicker } from '../../components/tag-picker'

export function PluginScanDialog({ services, agents, config, onClose, onImported }: { services: PluginScanServices; agents: readonly AgentId[]; config: AgentConfig; onClose: () => void; onImported: () => void }) {
  const { t } = useTranslation()
  const available = agents.filter(agent => services.supports(agent))
  const [chosen, setChosen] = useState<AgentId[]>(available)
  const [rows, setRows] = useState<PluginScanRow[]>([])
  const [busy, setBusy] = useState<'scan' | 'import' | 'prepareRemove' | 'remove' | null>(null)
  const pending = useRef(false)
  const closeAfterWork = useRef(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [scanned, setScanned] = useState(false)
  const [message, setMessage] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [tagTarget, setTagTarget] = useState<string | null>(null)
  const [removalEntries, setRemovalEntries] = useState<import('../../../application/plugin-removal').PluginRemovalEntry[] | null>(null)
  const label = (agent: AgentId) => agent === 'agentsSharedSkills' ? agent : config.agents[agent]?.info.name ?? agent
  const canImport = (row: PluginScanRow) => ['new', 'failed'].includes(row.status)
  const canRemove = (row: PluginScanRow) => row.status === 'invalid' && !row.readOnly && Boolean(services.removal)
  const selected = rows.filter(row => row.selected && (canImport(row) || canRemove(row)))
  const mode = selected.length ? selected[0].status === 'invalid' ? 'remove' : 'import' : null
  const eligible = rows.filter(mode === 'remove' ? canRemove : mode === 'import' || rows.some(canImport) ? canImport : canRemove)
  const canSelect = (row: PluginScanRow) => (canImport(row) || canRemove(row)) && (!mode || (mode === 'remove' ? canRemove(row) : canImport(row)))
  const tagRow = rows.find(row => row.id === tagTarget)
  const close = () => {
    if (tagTarget || removalEntries || closeAfterWork.current) return
    if (pending.current || scanned && !(rows.length > 0 && rows.every(row => row.status === 'imported'))) setConfirmClose(true)
    else onClose()
  }
  const confirmExit = () => {
    if (!pending.current) { onClose(); return }
    closeAfterWork.current = true; services.cancel?.(); setConfirmClose(false)
  }
  const scan = async () => {
    if (pending.current || !chosen.length) return
    pending.current = true; setBusy('scan'); setMessage(''); setRows([]); setScanned(false)
    try {
      const result = await services.scan(chosen)
      if (result.ok) {
        setRows(result.value.rows); setTags(result.value.tags); setScanned(true)
        if (result.value.failures.length) setMessage(t('pluginScan.scanPartial', { agents: [...new Set(result.value.failures.map(failure => label(failure.agentId)))].join(', ') }))
      } else setMessage(t('pluginScan.scanFailed'))
    } catch { setMessage(t('pluginScan.scanFailed')) }
    finally { pending.current = false; setBusy(null); if (closeAfterWork.current) onClose() }
  }
  const importRows = async () => {
    if (pending.current || !selected.length || mode !== 'import') return
    pending.current = true; setBusy('import'); setMessage('')
    let changed = false
    try {
      await services.importSelected(selected, row => {
        if (row.status === 'imported') changed = true
        setRows(current => current.map(item => item.id === row.id ? row : item))
        if (row.status === 'imported' && row.error) setMessage(t('pluginScan.tagsFailed'))
      })
    } catch { setMessage(t('pluginScan.importFailed')) }
    finally { if (changed) onImported(); pending.current = false; setBusy(null); if (closeAfterWork.current) onClose() }
  }
  const prepareRemoval = async () => {
    if (pending.current || mode !== 'remove' || !services.removal) return
    pending.current = true; setBusy('prepareRemove'); setMessage('')
    try {
      const result = await services.removal.prepare(selected)
      if (result.skipped.length) setMessage(t('pluginRemoval.skipped', { names: result.skipped.join(', ') }))
      if (result.entries.length) setRemovalEntries(result.entries)
    } catch { setMessage(t('pluginRemoval.failed')) }
    finally { pending.current = false; setBusy(null); if (closeAfterWork.current) onClose() }
  }
  const removeRows = async () => {
    if (pending.current || !removalEntries || !services.removal) return
    pending.current = true; setBusy('remove')
    let changed = false
    try {
      await services.removal.remove(removalEntries, (id, removed) => {
        if (removed) { changed = true; setRows(current => current.filter(row => row.id !== id)) }
        else { setMessage(t('pluginRemoval.failed')); setRows(current => current.map(row => row.id === id ? { ...row, selected: false } : row)) }
      })
    } catch { setMessage(t('pluginRemoval.failed')) }
    finally { if (changed) onImported(); setRemovalEntries(null); pending.current = false; setBusy(null) }
  }
  return <><ActionDialog className="modal-plugin-scan" initialFocus="container" onClose={close} closeOnBackdrop title={<>{t('pluginScan.title')}<CloseButton placement="dialog" label={t('operationError.close')} disabled={closeAfterWork.current} onClick={close} /></>} footer={null}>
    <div className="plugin-scan-layout">
      <aside className="plugin-scan-agents">
        <label className="plugin-scan-agent-heading"><Checkbox aria-label={t('pluginScan.chooseAgent')} disabled={Boolean(busy) || !available.length} checked={available.length > 0 && available.every(agent => chosen.includes(agent))} onChange={event => setChosen(event.target.checked ? available : [])} />{t('pluginScan.chooseAgent')}</label>
        <div className="plugin-scan-agent-list">{available.map(agent => <label key={agent}><Checkbox disabled={Boolean(busy)} checked={chosen.includes(agent)} onChange={event => setChosen(current => event.target.checked ? [...current, agent] : current.filter(id => id !== agent))} />{label(agent)}</label>)}{!available.length && <p>{t('pluginScan.noAgents')}</p>}</div>
        <Button disabled={Boolean(busy) || !chosen.length} onClick={() => void scan()}>{busy === 'scan' ? <><span className="skill-import-spinner" />{t('pluginScan.scanning')}</> : t('pluginScan.start')}</Button>
      </aside>
      <section className="plugin-scan-results">
        <div className="plugin-scan-scroll"><table><colgroup><col className="plugin-scan-check" /><col className="plugin-scan-agent" /><col /><col /><col className="plugin-scan-status" /></colgroup><thead><tr>
          <th><Checkbox aria-label={t('pluginScan.selectAll')} checked={eligible.length > 0 && selected.length === eligible.length} disabled={Boolean(busy) || !eligible.length} onChange={event => setRows(current => current.map(row => eligible.some(item => item.id === row.id) ? { ...row, selected: event.target.checked } : row))} /></th>
          <th>{t('pluginScan.agent')}</th><th>{t('newProject.categories.plugin')}</th><th>{t('skillImport.tags')}</th><th>{t('skillImport.status')}</th>
        </tr></thead><tbody>{rows.map(row => {
          const selectable = canImport(row) || canRemove(row)
          return <tr key={row.id} className={['inLibrary', 'archived'].includes(row.status) ? 'is-existing' : undefined}>
            <td>{selectable && <Checkbox aria-label={row.name} disabled={Boolean(busy) || !canSelect(row)} checked={row.selected} onChange={event => setRows(current => current.map(item => item.id === row.id ? { ...item, selected: event.target.checked } : item))} />}</td>
            <td>{label(row.agentId)}</td><td title={[row.description, row.identifier, row.path].filter(Boolean).join('\n')}>{row.name}{row.readOnly && <span className="plugin-scan-readonly"> ({t('libraryPage.readOnly')})</span>}</td>
            <td><div className="skill-import-tags">{row.tags.map(tag => canImport(row) && !row.readOnly ? <Tag key={tag} label={tag} selected size="small" disabled={Boolean(busy)} onRemove={() => setRows(current => current.map(item => item.id === row.id ? { ...item, tags: item.tags.filter(value => value !== tag) } : item))} removeLabel={t('libraryDetail.removeTag', { tag })} /> : <Tag key={tag} label={tag} selected size="small" />)}{canImport(row) && !row.readOnly && <TagAddButton label={t('skillImport.tags')} disabled={Boolean(busy)} onClick={() => setTagTarget(row.id)} />}</div></td>
            <td className={`plugin-scan-status--${row.status}`} title={row.status === 'invalid' ? t('pluginRemoval.unavailableHint') : row.error ? row.status === 'imported' ? t('pluginScan.tagsFailed') : t(`errors.${row.error.code}`) : undefined}>{t(row.status === 'invalid' ? 'pluginScanInvalid' : `pluginScan.status.${row.status}`)}</td>
          </tr>
        })}</tbody></table>{!rows.length && <p className={`plugin-scan-empty${!scanned && !busy ? ' plugin-scan-empty--initial' : ''}`}>{busy === 'scan' ? t('pluginScan.scanning') : scanned ? t('pluginScan.empty') : t('pluginScan.prompt')}</p>}</div>
        {message && <p role="alert" className="plugin-scan-error">{message}</p>}
        <footer className="plugin-scan-footer"><span>{t('pluginScan.count', { selected: selected.length, found: rows.length, new: rows.filter(canImport).length })}</span>{mode === 'remove' ? <Button className="plugin-scan-remove" disabled={Boolean(busy) || !selected.length} onClick={() => void prepareRemoval()}>{busy === 'prepareRemove' && <span className="skill-import-spinner" />}{t('missingPlugin.remove')}</Button> : <Button disabled={Boolean(busy) || !selected.length} onClick={() => void importRows()}>{busy === 'import' ? <span className="skill-import-spinner" /> : <span className="skill-import-download-icon" aria-hidden="true" />}{t('skillImport.import')}</Button>}</footer>
      </section>
    </div>
  </ActionDialog>{removalEntries && <ActionDialog className="modal-resource-delete" initialFocus="container" busy={busy === 'remove'} title={removalEntries.length === 1 ? t('missingPlugin.title', { name: removalEntries[0].row.name }) : t('pluginRemoval.title', { count: removalEntries.length })} onClose={() => setRemovalEntries(null)} footer={<><Button variant="secondary" disabled={busy === 'remove'} onClick={() => setRemovalEntries(null)}>{t('missingPlugin.keep')}</Button><Button className="plugin-scan-remove" disabled={busy === 'remove'} onClick={() => void removeRows()}>{t('missingPlugin.remove')}</Button></>}>
      <p>{t('missingPlugin.description')}</p>
      {removalEntries.map(entry => <section key={entry.row.id}>
        <h3>{entry.row.name}</h3><ul>
          <li>{t('libraryPage.deletePluginInfo')}</li>
          {entry.preview.items.some(item => item.scope === 'project' && item.item === 'entry') && <li>{t('libraryPage.deletePluginProjects')}</li>}
          {entry.preview.items.some(item => item.scope === 'preset') && <li>{t('libraryPage.deletePluginPresets', { name: entry.row.name })}</li>}
        </ul>
        <table className="skill-delete-table"><colgroup><col className="skill-delete-table__scope" /><col className="skill-delete-table__item" /><col /></colgroup><thead><tr>{['scope', 'item', 'path'].map(field => <th key={field}>{t(`libraryPage.deleteSkillColumn.${field}`)}</th>)}</tr></thead><tbody>{entry.preview.items.map((item, index) => <tr key={index}><td>{t(`libraryPage.deleteSkillScope.${item.scope}`)}</td><td>{t(item.scope === 'library' ? 'libraryPage.deletePluginRecord' : item.item === 'entry' ? 'libraryPage.deletePluginEntry' : `libraryPage.deleteSkillItem.${item.item}`)}</td><td><span className="skill-delete-path" title={item.path}>{item.path}</span></td></tr>)}</tbody></table>
      </section>)}
    </ActionDialog>}{confirmClose && <ActionDialog initialFocus="container" title={t('pluginScan.closeTitle')} onClose={() => setConfirmClose(false)} footer={<><Button variant="secondary" onClick={() => setConfirmClose(false)}>{t('skillImport.keepWorking')}</Button><Button onClick={confirmExit}>{t('skillImport.close')}</Button></>}><p>{t('pluginScan.closeBody')}</p></ActionDialog>}{tagRow && <TagPicker availableTags={[...new Set([...tags, ...rows.flatMap(row => row.tags)])]} selectedTags={tagRow.tags} onApply={values => setRows(current => current.map(row => row.id === tagRow.id ? { ...row, tags: values } : row))} onClose={() => setTagTarget(null)} />}</>
}
