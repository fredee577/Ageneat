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
  const [busy, setBusy] = useState<'scan' | 'import' | null>(null)
  const pending = useRef(false)
  const closeAfterWork = useRef(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [scanned, setScanned] = useState(false)
  const [message, setMessage] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [tagTarget, setTagTarget] = useState<string | null>(null)
  const label = (agent: AgentId) => agent === 'agentsSharedSkills' ? agent : config.agents[agent]?.info.name ?? agent
  const eligible = rows.filter(row => ['new', 'failed'].includes(row.status))
  const selected = eligible.filter(row => row.selected)
  const tagRow = rows.find(row => row.id === tagTarget)
  const close = () => {
    if (tagTarget || closeAfterWork.current) return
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
    if (pending.current || !selected.length) return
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
  return <><ActionDialog className="plugin-scan-dialog" initialFocus="container" onClose={close} closeOnBackdrop title={<>{t('pluginScan.title')}<CloseButton placement="dialog" label={t('operationError.close')} disabled={closeAfterWork.current} onClick={close} /></>} footer={null}>
    <div className="plugin-scan-layout">
      <aside className="plugin-scan-agents">
        <label className="plugin-scan-agent-heading"><Checkbox aria-label={t('pluginScan.chooseAgent')} disabled={Boolean(busy) || !available.length} checked={available.length > 0 && available.every(agent => chosen.includes(agent))} onChange={event => setChosen(event.target.checked ? available : [])} />{t('pluginScan.chooseAgent')}</label>
        <div className="plugin-scan-agent-list">{available.map(agent => <label key={agent}><Checkbox disabled={Boolean(busy)} checked={chosen.includes(agent)} onChange={event => setChosen(current => event.target.checked ? [...current, agent] : current.filter(id => id !== agent))} />{label(agent)}</label>)}{!available.length && <p>{t('pluginScan.noAgents')}</p>}</div>
        <Button disabled={Boolean(busy) || !chosen.length} onClick={() => void scan()}>{busy === 'scan' ? <><span className="skill-import-spinner" />{t('pluginScan.scanning')}</> : t('pluginScan.start')}</Button>
      </aside>
      <section className="plugin-scan-results">
        <div className="plugin-scan-scroll"><table><colgroup><col className="plugin-scan-check" /><col className="plugin-scan-agent" /><col /><col /><col className="plugin-scan-status" /></colgroup><thead><tr>
          <th><Checkbox aria-label={t('pluginScan.selectAll')} checked={eligible.length > 0 && selected.length === eligible.length} disabled={Boolean(busy) || !eligible.length} onChange={event => setRows(current => current.map(row => ['new', 'failed'].includes(row.status) ? { ...row, selected: event.target.checked } : row))} /></th>
          <th>{t('pluginScan.agent')}</th><th>{t('newProject.categories.plugin')}</th><th>{t('skillImport.tags')}</th><th>{t('skillImport.status')}</th>
        </tr></thead><tbody>{rows.map(row => {
          const selectable = ['new', 'failed'].includes(row.status)
          return <tr key={row.id} className={['inLibrary', 'archived'].includes(row.status) ? 'is-existing' : undefined}>
            <td>{selectable && <Checkbox aria-label={row.name} disabled={Boolean(busy)} checked={row.selected} onChange={event => setRows(current => current.map(item => item.id === row.id ? { ...item, selected: event.target.checked } : item))} />}</td>
            <td>{label(row.agentId)}</td><td title={[row.description, row.identifier, row.path].filter(Boolean).join('\n')}>{row.name}{row.readOnly && <span className="plugin-scan-readonly"> ({t('libraryPage.readOnly')})</span>}</td>
            <td><div className="skill-import-tags">{row.tags.map(tag => selectable && !row.readOnly ? <Tag key={tag} label={tag} selected size="small" disabled={Boolean(busy)} onRemove={() => setRows(current => current.map(item => item.id === row.id ? { ...item, tags: item.tags.filter(value => value !== tag) } : item))} removeLabel={t('libraryDetail.removeTag', { tag })} /> : <Tag key={tag} label={tag} selected size="small" />)}{selectable && !row.readOnly && <TagAddButton label={t('skillImport.tags')} disabled={Boolean(busy)} onClick={() => setTagTarget(row.id)} />}</div></td>
            <td className={`plugin-scan-status--${row.status}`} title={row.error ? row.status === 'imported' ? t('pluginScan.tagsFailed') : t(`errors.${row.error.code}`) : undefined}>{t(`pluginScan.status.${row.status}`)}</td>
          </tr>
        })}</tbody></table>{!rows.length && <p className={`plugin-scan-empty${!scanned && !busy ? ' plugin-scan-empty--initial' : ''}`}>{busy === 'scan' ? t('pluginScan.scanning') : scanned ? t('pluginScan.empty') : t('pluginScan.prompt')}</p>}</div>
        {message && <p role="alert" className="plugin-scan-error">{message}</p>}
        <footer className="plugin-scan-footer"><span>{t('pluginScan.count', { selected: selected.length, found: rows.length, new: eligible.length })}</span><Button disabled={Boolean(busy) || !selected.length} onClick={() => void importRows()}>{busy === 'import' ? <span className="skill-import-spinner" /> : <span className="skill-import-download-icon" aria-hidden="true" />}{t('skillImport.import')}</Button></footer>
      </section>
    </div>
  </ActionDialog>{confirmClose && <ActionDialog initialFocus="container" title={t('pluginScan.closeTitle')} onClose={() => setConfirmClose(false)} footer={<><Button variant="secondary" onClick={() => setConfirmClose(false)}>{t('skillImport.keepWorking')}</Button><Button onClick={confirmExit}>{t('skillImport.close')}</Button></>}><p>{t('pluginScan.closeBody')}</p></ActionDialog>}{tagRow && <TagPicker availableTags={[...new Set([...tags, ...rows.flatMap(row => row.tags)])]} selectedTags={tagRow.tags} onApply={values => setRows(current => current.map(row => row.id === tagRow.id ? { ...row, tags: values } : row))} onClose={() => setTagTarget(null)} />}</>
}
