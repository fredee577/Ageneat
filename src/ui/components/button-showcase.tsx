import { useState } from 'react'
import { useTranslation } from 'react-i18next'

const feedbackKeys = {
  idle: 'buttons.feedback.idle',
  created: 'buttons.feedback.created',
  saved: 'buttons.feedback.saved',
  cancelled: 'buttons.feedback.cancelled',
  added: 'buttons.feedback.added',
  removeExample: 'buttons.feedback.removeExample',
} as const

export function ButtonShowcase() {
  const { t } = useTranslation()
  const [notice, setNotice] = useState<keyof typeof feedbackKeys>('idle')

  return (
    <div className="button-showcase">
      <div className="button-row">
        <button className="button button-primary" onClick={() => setNotice('created')} type="button">
          <span aria-hidden="true">✦</span> {t('buttons.createResource')}
        </button>
        <button className="button button-secondary" onClick={() => setNotice('saved')} type="button">
          {t('buttons.saveDraft')}
        </button>
        <button className="button button-ghost" onClick={() => setNotice('cancelled')} type="button">
          {t('buttons.cancel')}
        </button>
        <button className="button button-icon" aria-label={t('buttons.addResource')} onClick={() => setNotice('added')} type="button">
          +
        </button>
      </div>
      <div className="button-row">
        <button className="button button-primary" disabled type="button">{t('buttons.createResource')}</button>
        <button className="button button-danger" onClick={() => setNotice('removeExample')} type="button">{t('buttons.remove')}</button>
        <span className="button-feedback" role="status">{t(feedbackKeys[notice])}</span>
      </div>
    </div>
  )
}
