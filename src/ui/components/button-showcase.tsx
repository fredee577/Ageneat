import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './button'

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
        <Button onClick={() => setNotice('created')}>
          <span aria-hidden="true">✦</span> {t('buttons.createResource')}
        </Button>
        <Button onClick={() => setNotice('saved')} variant="secondary">
          {t('buttons.saveDraft')}
        </Button>
        <Button onClick={() => setNotice('cancelled')} variant="text">
          {t('buttons.cancel')}
        </Button>
        <Button aria-label={t('buttons.addResource')} className="button-icon" onClick={() => setNotice('added')} variant="text">
          +
        </Button>
      </div>
      <div className="button-row">
        <Button disabled>{t('buttons.createResource')}</Button>
        <Button onClick={() => setNotice('removeExample')} variant="secondary">{t('buttons.remove')}</Button>
        <span className="button-feedback" role="status">{t(feedbackKeys[notice])}</span>
      </div>
    </div>
  )
}
