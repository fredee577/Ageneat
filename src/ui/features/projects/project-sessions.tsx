import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectListItem } from '../../../contracts/project-discovery'
import type { ProjectSessionResult, ProjectSessionServices, SessionSummary } from '../../../contracts/project-session'
import { SessionCard } from '../../components/session-card'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'

export function ProjectSessions({ cachedResult, cacheVersion, onCache, project, services, notify, onDeleted }: {
  cachedResult?: ProjectSessionResult; cacheVersion: number; onCache: (result: ProjectSessionResult) => void; project: ProjectListItem; services: ProjectSessionServices; notify: (message: string) => void; onDeleted: () => void
}) {
  const { t } = useTranslation()
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [pending, setPending] = useState<SessionSummary | null>(null)
  const [now, setNow] = useState(Date.now())
  const [version, setVersion] = useState(0)
  const incomplete = useRef(cachedResult?.incomplete ?? false)
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60000); return () => window.clearInterval(timer) }, [])
  useEffect(() => {
    let active = true
    if (cachedResult) {
      incomplete.current = cachedResult.incomplete
      setSessions(cachedResult.sessions)
      setLoading(false)
      return
    }
    setLoading(true)
    void services.load(project).then((result) => {
      if (!active) return
      incomplete.current = result.incomplete
      setSessions(result.sessions)
      onCache(result)
      if (result.incomplete) notify(t('session.readFailed'))
    }).catch(() => { if (active) { setSessions([]); notify(t('session.readFailed')) } }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [cacheVersion, onCache, project, services, notify, t, version])
  async function perform(session: SessionSummary, remove: boolean) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      if (remove) {
        await services.remove(session)
        setSessions((items) => {
          const next = items.filter((item) => item.id !== session.id)
          onCache({ sessions: next, incomplete: incomplete.current })
          return next
        })
        setPending(null)
        onDeleted()
      } else await services.resume(session)
      notify(t(remove ? 'session.deleted' : 'session.launched'))
    } catch {
      notify(t(remove ? 'session.deleteFailed' : 'session.resumeFailed'))
      if (remove) { setPending(null); setVersion((value) => value + 1) }
    } finally { busyRef.current = false; setBusy(false) }
  }
  async function copy(session: SessionSummary) {
    try { await navigator.clipboard.writeText(session.resumeCommand); notify(t('session.copied')) }
    catch { notify(t('session.copyFailed')) }
  }
  return <>
    <div className="project-sessions" aria-busy={loading}>
      {loading ? <p className="projects-empty">{t('projects.loading')}</p> : sessions.length === 0 ? <p className="projects-empty">{t('session.empty')}</p> : sessions.map((session) => <SessionCard key={session.id} session={session} busy={busy} now={now} onCopy={() => void copy(session)} onResume={() => void perform(session, false)} onDelete={() => setPending(session)} />)}
    </div>
    {pending && <ActionDialog title={t('session.confirmTitle')} busy={busy} onClose={() => setPending(null)} footer={<>
      <Button variant="secondary" disabled={busy} onClick={() => setPending(null)}>{t('preset.cancel')}</Button>
      <Button disabled={busy} onClick={() => void perform(pending, true)}>{t('session.delete')}</Button>
    </>}><p>{t('session.confirmDelete', { title: pending.title || t('session.untitled') })}</p></ActionDialog>}
  </>
}
