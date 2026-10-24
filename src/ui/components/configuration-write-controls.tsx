import { Checkbox } from './form-controls'
import type { InitialSessionServices } from '../../application/initial-session'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { AppError } from '../../contracts/app-error'
import type { ProjectConflictResolution, ProjectGitIgnoreMode, ProjectPlan, PendingProject } from '../../contracts/project-write'
import type { ConfigurationWriteServices } from '../../application/project-write'
import type { PresetResourceReference } from '../../contracts/preset'
import type { AgentId } from '../../domain/agent'
import { HoverInfo } from './hover-info'
import { Button } from './button'
import { ActionDialog } from './action-dialog'
import { ActionDialog as PresetDialog } from './action-dialog'

const star = new URL('../../../asset/shiningstar.svg', import.meta.url).href
function preview(bytes: number[] | null): string {
  if (!bytes) return '—'
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes))
    if (text.includes('\0')) return `[Binary file: ${bytes.length} bytes]`
    return text.length > 20000 ? `${text.slice(0, 20000)}\n[Preview truncated]` : text
  } catch { return `[Binary file: ${bytes.length} bytes]` }
}

function configurationChanges(plan: ProjectPlan) {
  const previousIds = new Set(plan.snapshot.lock?.resources.map((resource) => resource.resourceId))
  const nextIds = new Set(plan.resources.map((resource) => resource.resourceId))
  const nativeIds = new Set(plan.snapshot.input.existingResources?.map(resource => resource.resourceId))
  const pluginDraft = plan.snapshot.input.pluginRemoval
  const pluginWrite = plan.writes.find(write => write.path === pluginDraft?.path)
  const pluginOutput = plan.snapshot.lock?.outputs.find(output => output.path === pluginDraft?.path)
  const previousPluginKeys = pluginWrite?.pluginKeys !== undefined ? pluginOutput?.pluginKeys ?? [] : pluginOutput?.ownedKeys ?? []
  const adoptedPlugins = pluginDraft?.retainedIdentifiers?.filter(id => !previousPluginKeys.includes(id)).length ?? 0
  return ['instruction', 'skill', 'mcp', 'plugin'].map((kind) => ({
    kind,
    added: [...nextIds].filter((id) => id.startsWith(`${kind}/`) && !previousIds.has(id) && !nativeIds.has(id)).length,
    adopted: [...nextIds].filter(id => id.startsWith(`${kind}/`) && !previousIds.has(id) && nativeIds.has(id)).length + (kind === 'plugin' ? adoptedPlugins : 0),
    removed: (plan.snapshot.input.existingResources?.filter(r => r.kind === kind && r.action === 'remove').length ?? 0) + [...previousIds].filter((id) => id.startsWith(`${kind}/`) && !nextIds.has(id)).length + (kind === 'plugin' ? plan.snapshot.input.pluginRemoval?.identifiers.length ?? 0 : 0),
    retained: [...nextIds].filter((id) => id.startsWith(`${kind}/`) && previousIds.has(id)).length,
  })).filter((change) => change.added || change.adopted || change.removed || change.retained)
}

function isReapplyOnly(plan: ProjectPlan): boolean {
  // 资源引用未变时，Copy/Symlink 切换仍是需要提交的实际变更。 / Mode changes require Apply even when resource references are unchanged.
  const skillModeChanged = plan.skills.some(skill => skill.resourceId && !skill.keepExisting && skill.mode !== (plan.snapshot.lock?.outputs.find(output => output.path === skill.path)?.mode ?? 'copy'))
  return !skillModeChanged && !plan.snapshot.input.existingResources?.some(r => r.action !== 'retain' || plan.resources.some(ref => ref.resourceId === r.resourceId)) && !plan.snapshot.input.pluginState?.changes.length && configurationChanges(plan).every((change) => !change.added && !change.adopted && !change.removed)
}

export function ProjectWriteControls({ reviewPath, beforeApply, initialSessions, existingResources, pluginRemoval, pluginState, removedResources, instruction, scope = 'project', skillModes, readyToPrepare = true, path, agentId, resources, gitIgnoreMode, disabled, services, onBusyChange, onSaved, onNoChanges, changeConfig, checkPendingOnMount = true }: {
  reviewPath?: string
  beforeApply?: (plan: ProjectPlan) => Promise<boolean>
  existingResources?: import('../../contracts/project-existing').ExistingResourceDraft[]
  initialSessions?: InitialSessionServices
  pluginRemoval?: import('../../contracts/project-write').PluginRemovalDraft
  pluginState?: import('../../contracts/project-write').PluginStateDraft
  removedResources?: string[]
  instruction?: import('../../contracts/project-write').InstructionDraft
  scope?: 'project' | 'user'
  skillModes?: Record<string, import('../../contracts/project-write').SkillWriteMode>
  readyToPrepare?: boolean
  path: string; agentId: AgentId | null; resources: PresetResourceReference[]; disabled: boolean
  gitIgnoreMode: ProjectGitIgnoreMode | null
  services: ConfigurationWriteServices; onBusyChange: (busy: boolean) => void; onSaved: (result: { skippedSkills: string[]; startInitialSession: boolean }) => void; onNoChanges?: () => void; changeConfig: boolean; checkPendingOnMount?: boolean
}) {
  const { t } = useTranslation()
  const labels = scope === 'user' ? 'agentWrite' : 'projectWrite'
  const creating = scope === 'project' && !changeConfig
  const [needsInitialSession, setNeedsInitialSession] = useState(false)
  const [autoStartSession, setAutoStartSession] = useState(true)
  const [loading, setLoading] = useState(false)
  const [checking, setChecking] = useState(false)
  const [plan, setPlan] = useState<ProjectPlan | null>(null)
  const [pending, setPending] = useState<PendingProject | null>(null)
  const [recovering, setRecovering] = useState(false)
  const [noChanges, setNoChanges] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const [pendingNoticeDismissed, setPendingNoticeDismissed] = useState(false)
  const [conflictDecisions, setConflictDecisions] = useState<Record<string, ProjectConflictResolution>>({})
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false)
  useEffect(() => {
    let active = true
    setPlan(null); setPending(null); setError(null); setRecovering(false); setNoChanges(false); setChecking(false); setPendingNoticeDismissed(false); setConflictDecisions({})
    // 新建配置尚未产生 Ageneat 操作记录，不应因预填会话目录触发恢复检查。 / A new configuration has no Ageneat operation to recover, so a prefilled session directory must not trigger the recovery check.
    if (!path || !changeConfig || !checkPendingOnMount) return
    setChecking(true)
    void services.pendingProject(path).then((result) => {
      if (!active) return
      if (result.ok) { setPending(result.value); setPendingNoticeDismissed(false) }
      else setError(result.error)
    }).catch(() => { if (active) setError({ code: 'operationFailed', params: {} }) })
      .finally(() => { if (active) setChecking(false) })
    return () => { active = false }
  }, [changeConfig, checkPendingOnMount, path, services])
  useEffect(() => { onBusyChange(loading || checking || Boolean(plan) || recovering || noChanges) }, [loading, checking, plan, recovering, noChanges, onBusyChange])
  const prepare = async () => {
    if (!agentId || loading || checking || (!pending && !readyToPrepare)) return
    if (pending) { setRecovering(true); return }
    setLoading(true); setError(null)
    try {
      const result = await services.prepareProject({ path, agentId, existingResources, instruction, removedResources, resources, gitIgnoreMode, ...(pluginRemoval ? { pluginRemoval } : {}), ...(pluginState ? { pluginState } : {}), ...(skillModes ? { skillModes } : {}) })
      if (result.ok) {
        let offerInitialSession = false
        if (initialSessions) {
          const history = await initialSessions.hasHistory({ agentId, path })
          if (!history.ok) { setError(history.error); return }
          offerInitialSession = !history.value
          setNeedsInitialSession(offerInitialSession); setAutoStartSession(true)
        }
        if (result.value.snapshot.lock || result.value.conflicts?.length) {
          if (!result.value.conflicts?.length && isReapplyOnly(result.value) && !offerInitialSession) setNoChanges(true)
          else setPlan(result.value)
        }
        else setPlan(result.value)
      }
      else {
        setError(result.error)
        const interrupted = await services.pendingProject(path)
        if (interrupted.ok) { setPending(interrupted.value); setPendingNoticeDismissed(false) }
      }
    } catch { setError({ code: 'operationFailed', params: {} }) }
    finally { setLoading(false) }
  }
  const apply = async (nextPlan: ProjectPlan | null) => {
    const result = nextPlan ? await services.applyProject(nextPlan) : await services.resumeProject(path)
    if (result.ok) { setPending(null); onSaved({ skippedSkills: result.value.skippedSkills ?? [], startInitialSession: Boolean(nextPlan && (initialSessions ? needsInitialSession && autoStartSession : !nextPlan.snapshot.lock)) }) }
    else setError(result.error)
    const interrupted = await services.pendingProject(path)
    if (interrupted.ok) { setPending(interrupted.value); setPendingNoticeDismissed(false) }
  }
  const execute = async () => {
    if (loading || (!plan && !recovering)) return
    setLoading(true); setError(null)
    try {
      if (!recovering && plan && beforeApply) {
        setAwaitingConfirmation(true)
        if (!await beforeApply(plan)) return
        setAwaitingConfirmation(false)
      }
      await apply(recovering ? null : plan)
    }
    catch { setError({ code: 'operationFailed', params: {} }) }
    finally { setAwaitingConfirmation(false); setPlan(null); setRecovering(false); setLoading(false) }
  }
  const changes = plan ? configurationChanges(plan) : []
  const conflicts = plan?.conflicts ?? []
  const setConflictDecision = (id: string, decision: ProjectConflictResolution) => setConflictDecisions((current) => ({ ...current, [id]: decision }))
  const resolveConflicts = async () => {
    if (!plan || !services.resolveProjectConflicts || conflicts.some((conflict) => !conflictDecisions[conflict.id])) return
    setLoading(true); setError(null)
    try {
      const result = await services.resolveProjectConflicts(plan, conflictDecisions)
      if (result.ok) {
        if (!result.value.conflicts?.length && isReapplyOnly(result.value) && !needsInitialSession) { setPlan(null); setNoChanges(true) }
        else setPlan(result.value)
        setConflictDecisions({})
      }
      else setError(result.error)
    } catch { setError({ code: 'operationFailed', params: {} }) }
    finally { setLoading(false) }
  }
  const errorMessage = error ? t(`${scope === 'user' && ['identityConflict', 'pendingOperation'].includes(String(error.params.reason)) ? 'agentWrite.errors' : 'projectWrite.errors'}.${error.params.reason ?? 'writeFailed'}`, { defaultValue: t('projectWrite.errors.writeFailed'), path: error.params.path ?? '' }) : ''
  return <div className="project-write-controls">
    {error && createPortal(<ActionDialog title={t(error.params.reason === 'homeFolder' ? 'projectWrite.folderErrorTitle' : `${labels}.errorTitle`)} onClose={() => setError(null)}
      footer={<Button onClick={() => setError(null)}>{t(error.params.reason === 'homeFolder' ? 'projectWrite.folderErrorConfirm' : 'operationError.close')}</Button>}><p>{errorMessage}</p>{scope === 'user' && error.params.path && <code>{error.params.path}</code>}</ActionDialog>, document.body)}
    {pending && !error && !pendingNoticeDismissed && createPortal(<ActionDialog title={t(`${labels}.interruptedTitle`)} onClose={() => setPendingNoticeDismissed(true)}
      footer={<Button onClick={() => setPendingNoticeDismissed(true)}>{t('operationError.close')}</Button>}><p>{t(`${labels}.interrupted`)}</p></ActionDialog>, document.body)}
    {noChanges && createPortal(<ActionDialog title={t(`${labels}.noChangesTitle`)} onClose={() => setNoChanges(false)}
      footer={<Button onClick={() => { setNoChanges(false); onNoChanges?.() }}>{t('projectWrite.folderErrorConfirm')}</Button>}><p>{t(`${labels}.noChanges`)}</p></ActionDialog>, document.body)}
    <Button disabled={disabled || loading || checking || !path || !agentId || (!pending && (!readyToPrepare))} onClick={() => void prepare()}><img src={star} alt="" />{t(loading || checking ? 'projectWrite.working' : pending ? 'projectWrite.resume' : changeConfig ? 'projectWrite.apply' : 'newProject.create')}</Button>
    {(plan || recovering) && !awaitingConfirmation && createPortal(<PresetDialog title={t(conflicts.length ? 'projectWrite.conflictTitle' : recovering ? 'projectWrite.resume' : creating ? 'projectWrite.createReview' : `${labels}.review`)} busy={loading} onClose={() => { setPlan(null); setRecovering(false); setConflictDecisions({}) }}
      footer={conflicts.length ? <><Button variant="secondary" disabled={loading} onClick={() => { setPlan(null); setConflictDecisions({}) }}>{t('newProject.cancel')}</Button><Button disabled={loading || conflicts.some((conflict) => !conflictDecisions[conflict.id])} onClick={() => void resolveConflicts()}>{t('projectWrite.conflictConfirm')}</Button></> : <><Button variant="secondary" disabled={loading} onClick={() => { setPlan(null); setRecovering(false) }}>{t('newProject.cancel')}</Button><Button disabled={loading} onClick={() => void execute()}>{t(loading ? 'projectWrite.working' : recovering ? 'projectWrite.resume' : creating ? 'projectWrite.createConfirm' : 'projectWrite.confirm')}</Button></>}>
      {!conflicts.length && <p className="project-write-path">{reviewPath ?? plan?.snapshot.input.path ?? path}</p>}
      {conflicts.length > 0 && <div className="project-write-conflicts"><p className="project-write-conflicts__hint">{t('projectWrite.conflictExists')}</p>{conflicts.map((conflict) => <div className="project-write-conflict" key={conflict.id}><span title={conflict.path}>{t(`newProject.categories.${conflict.kind}`)}: {conflict.kind === 'mcp' || conflict.kind === 'plugin' ? conflict.path.split(': ').at(-1) : conflict.path.split('/').at(-1)}</span><div>{conflict.resolutions.map((resolution) => {
        const button = <Button disabled={loading} className={`project-write-conflict__option${conflictDecisions[conflict.id] === resolution ? ' is-selected' : ''}`} aria-pressed={conflictDecisions[conflict.id] === resolution} onClick={() => setConflictDecision(conflict.id, resolution)} variant="secondary">{t(`projectWrite.${resolution}`)}</Button>
        return resolution === 'append' ? <HoverInfo key={resolution} showOnFocus={false} content={t('projectWrite.appendHint')}>{button}</HoverInfo> : <span key={resolution}>{button}</span>
      })}</div></div>)}</div>}
      {!conflicts.length && <>
      <p>{t(recovering ? 'projectWrite.resumeDescription' : creating ? 'projectWrite.createDescription' : `${labels}.description`)}</p>
      {plan && <ul>{changes.map((change) => <li key={change.kind}>
        {t(`newProject.categories.${change.kind}`)}: {[
          change.added ? t('projectWrite.addCount', { count: change.added }) : '',
          change.adopted ? `manage ${change.adopted}` : '',
          change.removed ? t('projectWrite.removeCount', { count: change.removed }) : '',
          change.retained ? t('projectWrite.reapplyCount', { count: change.retained }) : '',
        ].filter(Boolean).join(', ')}
      </li>)}</ul>}
      {needsInitialSession && !recovering && <div className="project-initial-session-option">
        <label><Checkbox checked={autoStartSession} disabled={loading} onChange={event => setAutoStartSession(event.currentTarget.checked)} />{t('initialSession.autoStart')}</label>
        <p>{t('initialSession.autoStartHint')}</p>
      </div>}
      <details className="project-write-preview"><summary>{t('projectWrite.details')}</summary>
        {plan?.skills.map((skill) => <p key={skill.path}>{skill.resourceId === null ? '−' : '~'} {skill.path}</p>)}
        {plan?.writes.map((write) => <details key={write.path}>
          <summary>{write.bytes === null ? '−' : plan.snapshot.files.find((f) => f.path === write.path)?.bytes ? '~' : '+'} {write.path}</summary>
          <p>{t('projectWrite.before')}</p><pre>{preview(plan.snapshot.files.find((f) => f.path === write.path)?.bytes ?? null)}</pre>
          <p>{t('projectWrite.after')}</p><pre>{preview(write.bytes)}</pre>
        </details>)}
        {recovering && <ul>{pending?.paths.map((item) => <li key={item}>{item}</li>)}</ul>}
      </details>
      </>}
    </PresetDialog>, document.body)}
  </div>
}
