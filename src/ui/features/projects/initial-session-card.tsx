import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { InitialSessionOutcome } from '../../../contracts/initial-session'

type InitialSessionCardState = 'running' | 'applied' | InitialSessionOutcome
const successIcon = new URL('../../../../asset/circle-check.svg', import.meta.url).href
const failureIcon = new URL('../../../../asset/circle-alert.svg', import.meta.url).href
const iconMask = (src: string) => ({ maskImage: `url(${JSON.stringify(src)})`, WebkitMaskImage: `url(${JSON.stringify(src)})` })

export function InitialSessionCard({ state, onClose }: { state: InitialSessionCardState; onClose: () => void }) {
  const { t } = useTranslation()
  const completed = state !== 'running'
  const configApplied = state === 'applied' || state === 'existing'
  const success = state === 'ready' || configApplied
  const title = state === 'running'
    ? t('initialSession.initializing')
    : configApplied ? t('projectWrite.saved') : success ? t('initialSession.ready') : t('initialSession.failed')
  const description = state === 'running'
    ? t('initialSession.starting')
    : configApplied ? null : success ? t('initialSession.readyDescription')
      : state === 'launchFailed' ? t('initialSession.launchFailed') : t('initialSession.timeout')
  return createPortal(<div aria-live="polite" className={`initial-session-card-backdrop${completed ? ' is-complete' : ''}`} onPointerDown={completed ? onClose : undefined} role="presentation">
    <section aria-labelledby="initial-session-title" aria-modal="true" className={`initial-session-card initial-session-card--${state}`} role="dialog">
      {state === 'running' ? <span aria-hidden="true" className="initial-session-card__spinner" /> : <span aria-hidden="true" className={`initial-session-card__result${success ? ' is-success' : ' is-failure'}`} style={iconMask(success ? successIcon : failureIcon)} />}
      <h2 id="initial-session-title">{title}</h2>
      {description && <p>{description}</p>}
    </section>
  </div>, document.body)
}
