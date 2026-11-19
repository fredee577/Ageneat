import { EmptyValue } from '../../components/empty-value'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { hasConfirmedLoadReduction, type SessionLoadSummary } from '../../../application/session-load-summary'
import { Button } from '../../components/button'

export function DoneStep({ onEnter, onStartAgeneat, summaries }: { onEnter: () => void, onStartAgeneat: () => void, summaries: readonly SessionLoadSummary[] }) {
  const { t } = useTranslation()

  useEffect(() => {
    onEnter()
  }, [onEnter])

  return <section className="done-step">
    <div className="done-card">
      <header className="done-heading">
        <p>{t(hasConfirmedLoadReduction(summaries) ? 'done.headline' : 'done.initializationComplete')}</p>
      </header>
      <div className="done-summary-table">
        <div className="done-summary-row is-header">
          <span>{t('done.userScope')}</span>
          <SummaryHeading label={t('done.instruction')} unit={t('done.estimatedTokens')} />
          <SummaryHeading label={t('done.skill')} unit={t('done.removed')} />
          <SummaryHeading label={t('done.plugin')} unit={t('done.disabled')} />
          <SummaryHeading label={t('done.mcp')} unit={t('done.disabled')} />
        </div>
        {summaries.map((summary) => <div className="done-summary-row" key={summary.agentId}>
          <span>{agentName(summary.agentId, t)}</span>
          <span>{formatTokenDelta(summary.instructionDeltaTokens, t)}</span>
          <span>{formatCountDelta(summary.skillRemovedCount)}</span>
          <span>{formatCountDelta(summary.pluginDisabledCount)}</span>
          <span>{formatCountDelta(summary.mcpDisabledCount)}</span>
        </div>)}
      </div>
      <Button className="done-start-button" onClick={onStartAgeneat}>
        <img alt="" src="/asset/logo-3.svg" />
        {t('done.start')}
      </Button>
    </div>
  </section>
}

function SummaryHeading({ label, unit }: { label: string, unit: string }) {
  return <span className="done-summary-heading"><strong>{label}</strong><small>{unit}</small></span>
}

function agentName(agentId: SessionLoadSummary['agentId'], t: (key: string) => string): string {
  if (agentId === 'agentsSharedSkills') return '/.agents'
  return t(`initialization.agents.${agentId}`)
}

function formatTokenDelta(delta: number | null, t: (key: string) => string) {
  return delta === null ? <EmptyValue /> : delta === 0 ? '0' : `${formatDelta(delta)} ${t('done.tokens').toLowerCase()}`
}

function formatCountDelta(count: number) {
  return count === 0 ? <EmptyValue /> : `−${count}`
}

function formatDelta(delta: number): string {
  return delta < 0 ? `−${Math.abs(delta)}` : `+${delta}`
}
