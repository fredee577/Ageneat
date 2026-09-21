import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AppError } from '../../../contracts/app-error'
import type { ProjectPlan, PendingProject } from '../../../contracts/project-write'
import type { ProjectWriteServices } from '../../../application/project-write'
import type { PresetResourceReference } from '../../../contracts/preset'
import type { AgentId } from '../../../domain/agent'
import { Button } from '../../components/button'
import { PresetDialog } from './preset-dialog'

const star = new URL('../../../../asset/blackstar.svg', import.meta.url).href
function preview(bytes: number[] | null): string {
  if (!bytes) return '—'
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes))
    if (text.includes('\0')) return `[Binary file: ${bytes.length} bytes]`
    return text.length > 20000 ? `${text.slice(0, 20000)}\n[Preview truncated]` : text
  } catch { return `[Binary file: ${bytes.length} bytes]` }
}
export function ProjectWriteControls({ path, agentId, resources, disabled, services, onBusyChange, onSaved }: {
  path: string; agentId: AgentId | null; resources: PresetResourceReference[]; disabled: boolean
  services: ProjectWriteServices; onBusyChange: (busy: boolean) => void; onSaved: () => void
}) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(false)
  const [checking, setChecking] = useState(false)
  const [plan, setPlan] = useState<ProjectPlan | null>(null)
  const [pending, setPending] = useState<PendingProject | null>(null)
  const [recovering, setRecovering] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  useEffect(() => {
    let active = true
    setPlan(null); setPending(null); setError(null); setRecovering(false); setChecking(false)
    if (!path) return
    setChecking(true)
    void services.pendingProject(path).then((result) => {
      if (!active) return
      if (result.ok) setPending(result.value)
      else setError(result.error)
    }).catch(() => { if (active) setError({ code: 'operationFailed', params: {} }) })
      .finally(() => { if (active) setChecking(false) })
    return () => { active = false }
  }, [path, services])
  useEffect(() => { onBusyChange(loading || checking || Boolean(plan) || recovering) }, [loading, checking, plan, recovering, onBusyChange])
  const prepare = async () => {
    if (!agentId || loading || checking) return
    if (pending) { setRecovering(true); return }
    setLoading(true); setError(null)
    try {
      const result = await services.prepareProject({ path, agentId, resources })
      if (result.ok) {
        if (result.value.snapshot.lock) setPlan(result.value)
        else await apply(result.value)
      }
      else {
        setError(result.error)
        const interrupted = await services.pendingProject(path)
        if (interrupted.ok) setPending(interrupted.value)
      }
    } catch { setError({ code: 'operationFailed', params: {} }) }
    finally { setLoading(false) }
  }
  const apply = async (nextPlan: ProjectPlan | null) => {
    const result = nextPlan ? await services.applyProject(nextPlan) : await services.resumeProject(path)
    if (result.ok) { setPending(null); onSaved() }
    else setError(result.error)
    const interrupted = await services.pendingProject(path)
    if (interrupted.ok) setPending(interrupted.value)
  }
  const execute = async () => {
    if (loading || (!plan && !recovering)) return
    setLoading(true); setError(null)
    try { await apply(recovering ? null : plan) }
    catch { setError({ code: 'operationFailed', params: {} }) }
    finally { setPlan(null); setRecovering(false); setLoading(false) }
  }
  const previousIds = new Set(plan?.snapshot.lock?.resources.map((resource) => resource.resourceId))
  const nextIds = new Set(plan?.snapshot.input.resources.map((resource) => resource.resourceId))
  const changes = ['instruction', 'skill', 'mcp', 'plugin'].map((kind) => ({
    kind,
    added: [...nextIds].filter((id) => id.startsWith(`${kind}/`) && !previousIds.has(id)).length,
    removed: [...previousIds].filter((id) => id.startsWith(`${kind}/`) && !nextIds.has(id)).length,
    retained: [...nextIds].filter((id) => id.startsWith(`${kind}/`) && previousIds.has(id)).length,
  })).filter((change) => change.added || change.removed || change.retained)
  return <div className="project-write-controls">
    {error && <p className="preset-feedback is-error" role="alert">{t(`projectWrite.errors.${error.params.reason ?? 'writeFailed'}`, { defaultValue: t('projectWrite.errors.writeFailed'), path: error.params.path ?? '' })}</p>}
    {pending && <p className="project-preview__notice" role="status">{t('projectWrite.interrupted')}</p>}
    <Button disabled={disabled || loading || checking || !path || !agentId || (!pending && !resources.length)} onClick={() => void prepare()}><img src={star} alt="" />{t(loading || checking ? 'projectWrite.working' : pending ? 'projectWrite.resume' : 'newProject.create')}</Button>
    {(plan || recovering) && <PresetDialog title={t(recovering ? 'projectWrite.resume' : 'projectWrite.review')} busy={loading} onClose={() => { setPlan(null); setRecovering(false) }}
      footer={<><Button variant="secondary" disabled={loading} onClick={() => { setPlan(null); setRecovering(false) }}>{t('newProject.cancel')}</Button><Button disabled={loading} onClick={() => void execute()}>{t(loading ? 'projectWrite.working' : recovering ? 'projectWrite.resume' : 'projectWrite.confirm')}</Button></>}>
      <p className="project-write-path">{path}</p>
      <p>{t(recovering ? 'projectWrite.resumeDescription' : 'projectWrite.description')}</p>
      {plan && <ul>{changes.map((change) => <li key={change.kind}>
        {t(`newProject.categories.${change.kind}`)}: {[
          change.added ? t('projectWrite.addCount', { count: change.added }) : '',
          change.removed ? t('projectWrite.removeCount', { count: change.removed }) : '',
          change.retained ? t('projectWrite.reapplyCount', { count: change.retained }) : '',
        ].filter(Boolean).join(', ')}
      </li>)}</ul>}
      <details className="project-write-preview"><summary>{t('projectWrite.details')}</summary>
        {plan?.writes.map((write) => <details key={write.path}>
          <summary>{write.bytes === null ? '−' : plan.snapshot.files.find((f) => f.path === write.path)?.bytes ? '~' : '+'} {write.path}</summary>
          <p>{t('projectWrite.before')}</p><pre>{preview(plan.snapshot.files.find((f) => f.path === write.path)?.bytes ?? null)}</pre>
          <p>{t('projectWrite.after')}</p><pre>{preview(write.bytes)}</pre>
        </details>)}
        {plan && <p>{t(plan.snapshot.gitExclude ? 'projectWrite.gitExclude' : 'projectWrite.noGit')}</p>}
        {recovering && <ul>{pending?.paths.map((item) => <li key={item}>{item}</li>)}</ul>}
      </details>
    </PresetDialog>}
  </div>
}
