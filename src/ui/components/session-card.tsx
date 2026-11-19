import { EmptyValue } from './empty-value'
import { useTranslation } from 'react-i18next'
import { Button } from './button'
import type { SessionSummary } from '../../contracts/project-session'

const icons = {
  play: new URL('../../../asset/play.svg', import.meta.url).href,
  trash: new URL('../../../asset/trash.svg', import.meta.url).href,
  copy: new URL('../../../asset/copy.svg', import.meta.url).href,
  clock: new URL('../../../asset/clock.svg', import.meta.url).href,
}
function Icon({ name }: { name: keyof typeof icons }) {
  return <span aria-hidden="true" className="session-card__icon" style={{ maskImage: `url(${JSON.stringify(icons[name])})`, WebkitMaskImage: `url(${JSON.stringify(icons[name])})` }} />
}
export type SessionCardData = Pick<SessionSummary, 'title' | 'projectPath' | 'createdAt' | 'updatedAt' | 'preview' | 'userMessageCount' | 'resumeCommand' | 'actions'>

export function SessionCard({ session, busy = false, now = Date.now(), onResume, onDelete, onCopy }: {
  session: SessionCardData; busy?: boolean; now?: number; onResume: () => void; onDelete: () => void; onCopy: () => void
}) {
  const { t, i18n } = useTranslation()
  const date = (value: string | null) => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(i18n.language, { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : <EmptyValue />
  const elapsed = session.updatedAt ? Math.max(0, now - Date.parse(session.updatedAt)) / 1000 : NaN
  const unit = elapsed >= 86400 ? 'day' : elapsed >= 3600 ? 'hour' : elapsed >= 60 ? 'minute' : 'second'
  const relative = Number.isFinite(elapsed) ? new Intl.RelativeTimeFormat(i18n.language, { numeric: 'auto' }).format(-Math.floor(elapsed / ({ day: 86400, hour: 3600, minute: 60, second: 1 }[unit])), unit) : <EmptyValue />
  return <article className="session-card">
    <header className="session-card__header">
      <h3 title={session.title}>{session.title || t('session.untitled')}</h3>
      <div className="session-card__actions">
        <Button variant="ghost" disabled={busy || (session.actions ? session.actions.resume === null : !session.projectPath)} onClick={onResume}><Icon name="play" />{t('session.resume')}</Button>
        {session.actions?.delete !== false && <Button variant="ghost" disabled={busy} onClick={onDelete}><Icon name="trash" />{t('session.delete')}</Button>}
      </div>
    </header>
    <div className="session-card__metadata"><span>{t('session.created')} <time dateTime={session.createdAt ?? undefined}>{date(session.createdAt)}</time></span>
      <span className="session-card__activity"><Icon name="clock" /><time dateTime={session.updatedAt ?? undefined}>{relative}</time></span>
    </div>
    <div className="session-card__preview">
      <div className="session-card__excerpt">
        <div className="session-card__command"><code title={session.resumeCommand}>{session.resumeCommand}</code><Button variant="ghost" disabled={session.actions?.resume === null} onClick={onCopy} aria-label={t('session.copy')} title={t('session.copy')}><Icon name="copy" /></Button></div>
        <p><span>{t('session.user')}</span><span className="session-card__message" title={session.preview}>{session.preview || t('session.noMessage')}</span><span className="session-card__turns" title={t('session.userMessageCount', { count: session.userMessageCount })} aria-label={t('session.userMessageCount', { count: session.userMessageCount })}>{session.userMessageCount}</span></p>
      </div>
    </div>
  </article>
}
