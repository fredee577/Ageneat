import { formatPath } from '../../format-path'
import { useTranslation } from 'react-i18next'
import type { DiscoveredAgent } from '../../../application/find-installed-agents'
import type { Edition } from '../../../contracts/agent-discovery'
import type { AgentConfig } from '../../../contracts/agent-config'
import { Select } from '../../components/form-controls'
import { IconTextButton } from '../../components/button'

export function DiscoveryResults({ agents, config, finding, saving, canStart, revealedCount = agents.length * 3, onChange, onStart }: {
  revealedCount?: number
  agents: DiscoveredAgent[]; config: AgentConfig; finding: boolean; saving: boolean; canStart: boolean
  onChange: (agentId: DiscoveredAgent['agentId'], edition: Edition, installed: boolean) => void
  onStart: () => void
}) {
  const { t } = useTranslation()
  const revealing = !finding && revealedCount < agents.length * 3
  return <div className="discovery-results">
    <header className="discovery-results__heading">
      {finding ? <h1><span aria-hidden="true" className="discovery-results__spinner" />{t('initialization.discovery.finding')}</h1> : <><h1>{t('initialization.discovery.title')}</h1><p>{t('initialization.discovery.hint')}</p></>}
    </header>
    <table className="discovery-results__table"><thead><tr><th>{t('initialization.discovery.agent')}</th><th>{t('technicalLabels.cli')}</th><th>{t('technicalLabels.desktop')}</th><th>{t('initialization.discovery.configRoot')}<span className="discovery-results__note">{t('initialization.discovery.defaultPathsHint')}</span></th></tr></thead>
      <tbody>{agents.map((agent, index) => {
        const rootPending = finding || index * 3 + 2 >= revealedCount
        const info = config.agents[agent.agentId]?.info
        return <tr key={agent.agentId} className={finding ? 'discovery-results__muted' : undefined}>
          <td><span className="discovery-results__agent">{info && <img alt="" src={info.logo} />}{info?.name ?? agent.agentId}</span></td>
          {(['cli', 'desktop'] as const).map((edition, column) => {
            const pending = finding || index * 3 + column >= revealedCount
            return <td key={edition}>
            {!info?.editions.includes(edition) ? <span className="discovery-results__unsupported">{t(edition === 'desktop' ? 'initialization.discovery.cliOnly' : 'initialization.discovery.desktopOnly')}</span> :
              <Select label={`${info.name} ${edition}`} disabled={finding || revealing || saving} className={pending || !agent.editions?.[edition]?.installed ? 'discovery-results__muted' : ''} value={pending ? '' : agent.editions?.[edition]?.installed ? 'installed' : 'uninstalled'} onChange={value => onChange(agent.agentId, edition, value === 'installed')} options={[...(pending ? [{ value: '', label: '-' }] : []), { value: 'installed', label: t('initialization.discovery.installed') }, { value: 'uninstalled', label: t('initialization.discovery.uninstalled') }]} />}
          </td>})}
          <td className={rootPending || !agent.configRoot ? 'discovery-results__muted' : ''}>{formatPath(agent.targetRoot)}{!rootPending && <span> → <span className={agent.configRoot ? 'discovery-results__found' : undefined}>{t(agent.configRoot ? 'initialization.discovery.found' : 'initialization.discovery.notFound')}</span></span>}</td>
        </tr>
      })}</tbody>
    </table>
    <div className="discovery-results__start">{!finding && !revealing && <IconTextButton className="start-scan-button" disabled={!canStart || saving} iconSrc="/asset/scan-text.svg" onClick={onStart}>{t('initialization.startScan')}</IconTextButton>}</div>
  </div>
}
