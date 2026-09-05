import { useTranslation } from 'react-i18next'

export function TypographyShowcase() {
  const { t } = useTranslation()

  return (
    <div className="type-showcase">
      <div className="type-scale">
        <div><span className="type-token">{t('typography.h1Token')}</span><h1>{t('typography.h1')}</h1></div>
        <div><span className="type-token">{t('typography.h2Token')}</span><h2>{t('typography.h2')}</h2></div>
        <div><span className="type-token">{t('typography.h3Token')}</span><h3>{t('typography.h3')}</h3></div>
        <div><span className="type-token">{t('typography.h4Token')}</span><h4>{t('typography.h4')}</h4></div>
      </div>
      <div className="type-support">
        <p>{t('typography.body')}</p>
        <div className="badge-row">
          <span className="badge badge-green">{t('typography.ready')}</span>
          <span className="badge">{t('typography.draft')}</span>
          <span className="badge badge-dark">{t('typography.managed')}</span>
        </div>
        <div className="notice"><span aria-hidden="true">✓</span> {t('typography.connectedAgents', { count: 4 })}</div>
      </div>
    </div>
  )
}
