import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentConfig } from '../../../contracts/agent-config'
import appConfig from '../../../../src-tauri/tauri.conf.json'
import { DottedDivider } from '../../components/dotted-divider'
import { HoverInfo } from '../../components/hover-info'

export function HomeVersionCard({ agentConfig, control, latest }: { agentConfig: AgentConfig; control: ReactNode; latest: ReactNode }) {
  const { t } = useTranslation()
  return (<section className="home-version" aria-label={t('homePage.ageneatVersion')}>
        <div className="home-version__heading"><h1>{t('homePage.ageneat')}</h1>{control}</div><DottedDivider />
        <dl><div><dt>{t('homePage.currentVersion')}</dt><dd>{appConfig.version}</dd></div><div><dt>{t('homePage.latestVersion')}</dt><dd>{latest}</dd></div></dl>
        <div className="home-version__supported"><h2>{t('homePage.supportedAgents')}</h2>
        <ul>{Object.entries(agentConfig.agents).map(([id, entry]) => entry && <li key={id}><HoverInfo content={<span className="home-version__agent-hint">{entry.info.name} - {entry.info.editions.map(edition => edition === 'cli' ? 'CLI' : 'Desktop').join(' · ')}</span>}><span className="home-version__agent" tabIndex={0} aria-label={`${entry.info.name}: ${entry.info.editions.map(edition => edition === 'cli' ? 'CLI' : 'Desktop').join(' · ')}`}><img src={entry.info.logo} alt="" /></span></HoverInfo></li>)}</ul></div>
      </section>)
}
