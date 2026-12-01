import { useTranslation } from 'react-i18next'
import { GuideTable } from './guide-layout'

const chapterIcon = new URL('../../../../asset/blackstar.svg', import.meta.url).href
const linkMask = `url("${new URL('../../../../asset/link.svg', import.meta.url).href}")`
const statusKeys = ['existing', 'modified', 'notInLibrary', 'new'] as const
const readonlyResources = [
  ['mcp', 'node_repl'],
  ['plugin', 'browser@openai-bundled'],
  ['plugin', 'computer-use@openai-bundled'],
  ['plugin', 'unified-computer-use@openai-bundled'],
  ['plugin', 'codex-app-tools@openai-bundled'],
] as const
const indicators = ['libraryLink', 'externalLink', 'unmanaged', 'managed'] as const

export function GuideManagementReference() {
  const { t } = useTranslation()
  return <>
    <section id="guide-resource-status" className="home-guide__section">
      <h2><img src={chapterIcon} alt="" />{t('homePage.resourceStatus.title')}</h2>
      <div className="home-guide__body">
        <p>{t('homePage.resourceStatus.intro')}</p>
        <ul>
          {statusKeys.map(key => <li key={key}><code>{key}</code> — {t(`homePage.resourceStatus.${key}`)}</li>)}
        </ul>
        <ul className="guide-status-icons" role="list">
          {indicators.map(key => <li key={key}>
            <span className="guide-status-icon" aria-hidden="true">
              {key === 'unmanaged' ? <span className="resource-lock-indicator" />
                : key === 'managed' ? <span className="project-management-indicator is-managed" />
                  : <span className={`resource-link-indicator${key === 'externalLink' ? ' is-external' : ''}`} style={{ maskImage: linkMask, WebkitMaskImage: linkMask }} />}
            </span>
            <span>{t(`homePage.resourceStatus.${key}`)}</span>
          </li>)}
        </ul>
        <h3>{t('homePage.readonlyResources.title')}</h3>
        <p>{t('homePage.readonlyResources.intro')}</p>
        <GuideTable className="guide-readonly-table" headers={[t('homePage.guideAgent'), t('homePage.readonlyResources.kind'), t('homePage.readonlyResources.identifier')]} rows={readonlyResources.map(([kind, identifier]) => ['Codex', t(`homePage.capabilities.${kind}`), <code>{identifier}</code>])} />
        <p className="guide-muted">{t('homePage.readonlyResources.updated', { date: '2026-11-30' })}<br />{t('homePage.readonlyResources.feedback')}</p>
      </div>
    </section>
  </>
}
