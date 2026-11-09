import { Trans, useTranslation } from 'react-i18next'

const chapterIcon = new URL('../../../../asset/blackstar.svg', import.meta.url).href
const linkMask = `url("${new URL('../../../../asset/link.svg', import.meta.url).href}")`
const statusKeys = ['existing', 'modified', 'notInLibrary', 'new'] as const
const indicators = ['libraryLink', 'externalLink', 'unmanaged', 'managed'] as const

export function GuideManagementReference() {
  const { t } = useTranslation()
  return <>
    <section id="guide-manage-config" className="home-guide__section">
      <h2><img src={chapterIcon} alt="" />{t('homePage.manageConfig.title')}</h2>
      <div className="home-guide__body">
        <p>{t('homePage.manageConfig.scopes')}</p>
        <p><Trans i18nKey="homePage.manageConfig.projectRecord" components={{ code: <code /> }} values={{ lockPath: '.ageneat/<agentId>/project-lock.json' }} /></p>
      </div>
    </section>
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
      </div>
    </section>
  </>
}
