import { Trans, useTranslation } from 'react-i18next'
import { GuideSection, GuideTable } from './guide-layout'
import { GuideManagementReference } from './guide-management-reference'

const recordPaths = [
  ['user', '~/.ageneat/agents/<agentId>/agent-lock.json'],
  ['shared', '~/.ageneat/agents/sharedskill/shared-skills-lock.json'],
  ['project', '<project>/.ageneat/<agentId>/project-lock.json'],
  ['library', '~/.ageneat/library/'],
  ['api', '~/.ageneat/secrets/api-registry.json'],
] as const

export function GuideContent() {
  const { t } = useTranslation()
  const scopeKeys = ['user', 'project', 'session'] as const
  const capabilities = ['prompt', 'skill', 'mcp', 'plugin', 'api'] as const
  return <>
    <GuideSection id="scope" title={t('homePage.guideScope.title')}>
      <GuideTable className="guide-scope-table guide-single-table" headers={['scope', 'method', 'effect', 'advice'].map(key => t(`homePage.guideScope.${key}`))} rows={scopeKeys.map(key => [
        t(`homePage.guideScope.${key}.title`),
        key === 'session' ? t('homePage.guideScope.session.method') : <>{t(`homePage.guideScope.${key}.method`)} <code>{key === 'user' ? '~/.claude/' : '<project>/.claude/'}</code></>,
        t(`homePage.guideScope.${key}.effect`), t(`homePage.guideScope.${key}.advice`),
      ])} />
    </GuideSection>
    <GuideSection id="capabilities" title={t('homePage.capabilities.title')}>
      <GuideTable className="guide-capability-table" headers={[t('homePage.guideAgent'), ...capabilities.map(key => t(`homePage.capabilities.${key}`))]} rows={[{ name: 'Claude', projectApi: true }, { name: 'Codex', projectApi: false }, { name: 'Pi', projectApi: false }].map(agent => [agent.name, ...capabilities.map(key => <span className={`guide-capability-mark${!agent.projectApi && key === 'api' ? ' is-unsupported' : ''}`} aria-label={t(!agent.projectApi && key === 'api' ? 'homePage.capabilities.unsupported' : 'homePage.capabilities.supported')}>{!agent.projectApi && key === 'api' ? '✕' : '✓'}</span>)])} />
      <ul>
        <li>{t('homePage.capabilities.skillModes')}
          <ul>
            <li>{t('homePage.capabilities.copy')}{t('homePage.capabilities.copyBody')}</li>
            <li>{t('homePage.capabilities.link')}{t('homePage.capabilities.linkBody')}</li>
          </ul>
        </li>
        <li>{t('homePage.capabilities.pluginBody')}</li>
        <li>{t('homePage.capabilities.piPlugins')}</li>
        <li>{t('homePage.capabilities.userApiOnly')}</li>
      </ul>
    </GuideSection>
    <GuideManagementReference />
    <GuideSection id="records" title={t('homePage.records.title')}>
      <p>{t('homePage.records.intro')}</p>
      <GuideTable className="guide-record-table" headers={[t('homePage.records.scope'), t('homePage.records.path')]} rows={recordPaths.map(([key, path]) => [t(`homePage.records.${key}`), <code>{path}</code>])} />
      <p><Trans i18nKey="homePage.records.agentHint" components={{ code: <code /> }} values={{ agentId: '<agentId>' }} /></p>
    </GuideSection>
  </>
}
