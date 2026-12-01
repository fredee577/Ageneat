import { formatPath } from '../format-path'
import { EmptyValue } from './empty-value'
import { configurationChanges, isReapplyOnly } from '../../application/configuration-changes'
import { Checkbox } from './form-controls'
import type { InitialSessionServices } from '../../application/initial-session'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { AppError } from '../../contracts/app-error'
import type { ProjectConflictResolution, ProjectGitIgnoreMode, ProjectPlan } from '../../contracts/project-write'
import type { ConfigurationWriteServices } from '../../application/project-write'
import type { PresetResourceReference } from '../../contracts/preset'
import type { AgentId } from '../../domain/agent'
import { HoverInfo } from './hover-info'
import { Button } from './button'
import { ActionDialog } from './action-dialog'
import { ActionDialog as PresetDialog } from './action-dialog'

const star = new URL('../../../asset/shiningstar.svg', import.meta.url).href
function preview(bytes: number[] | null) {
  if (!bytes) return <EmptyValue />
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes))
    if (text.includes('\0')) return `[Binary file: ${bytes.length} bytes]`
    return text.length > 20000 ? `${text.slice(0, 20000)}\n[Preview truncated]` : text
  } catch { return `[Binary file: ${bytes.length} bytes]` }
}

export function ProjectWriteControls({ onMissingPath, reviewPath, beforeApply, initialSessions, existingResources, pluginRemoval, pluginState, removedResources, instruction, instructionFiles, scope = 'project', skillModes, readyToPrepare = true, path, agentId, resources, gitIgnoreMode, disabled, services, onBusyChange, onSaved, onNoChanges, changeConfig }: {
  onMissingPath?: () => void
  reviewPath?: string
  beforeApply?: (plan: ProjectPlan) => Promise<boolean>
  existingResources?: import('../../contracts/project-existing').ExistingResourceDraft[]
  initialSessions?: InitialSessionServices
  pluginRemoval?: import('../../contracts/project-write').PluginRemovalDraft
  pluginState?: import('../../contracts/project-write').PluginStateDraft
  removedResources?: string[]
  instructionFiles?: import('../../contracts/project-write').InstructionFileDraft[]
  instruction?: import('../../contracts/project-write').InstructionDraft
  scope?: 'project' | 'user'
  skillModes?: Record<string, import('../../contracts/project-write').SkillWriteMode>
  readyToPrepare?: boolean
  path: string; agentId: AgentId | null; resources: PresetResourceReference[]; disabled: boolean
  gitIgnoreMode: ProjectGitIgnoreMode | null
  services: ConfigurationWriteServices; onBusyChange: (busy: boolean) => void; onSaved: (result: { skippedSkills: string[]; startInitialSession: boolean }) => void; onNoChanges?: () => void; changeConfig: boolean
}) {
  const { t } = useTranslation()
  const labels = scope === 'user' ? 'agentWrite' : 'projectWrite'
  const creating = scope === 'project' && !changeConfig
  const [needsInitialSession, setNeedsInitialSession] = useState(false)
  const [autoStartSession, setAutoStartSession] = useState(true)
  const [loading, setLoading] = useState(false)
  const [plan, setPlan] = useState<ProjectPlan | null>(null)
  const [noChanges, setNoChanges] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const [conflictDecisions, setConflictDecisions] = useState<Record<string, ProjectConflictResolution>>({})
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false)
  useEffect(() => {
    setPlan(null); setError(null); setNoChanges(false); setConflictDecisions({})
  }, [path, services])
  useEffect(() => { onBusyChange(loading || Boolean(plan) || noChanges) }, [loading, plan, noChanges, onBusyChange])
  const prepare = async () => {
    if (!path) { onMissingPath?.(); return }
    if (!agentId || loading || !readyToPrepare) return
    setLoading(true); setError(null)
    try {
      const result = await services.prepareProject({ path, agentId, existingResources, instruction, instructionFiles, removedResources, resources, gitIgnoreMode, ...(pluginRemoval ? { pluginRemoval } : {}), ...(pluginState ? { pluginState } : {}), ...(skillModes ? { skillModes } : {}) })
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
      }
    } catch { setError({ code: 'operationFailed', params: {} }) }
    finally { setLoading(false) }
  }
  const apply = async (nextPlan: ProjectPlan) => {
    const result = await services.applyProject(nextPlan)
    if (result.ok) { onSaved({ skippedSkills: result.value.skippedSkills ?? [], startInitialSession: Boolean(nextPlan && (initialSessions ? needsInitialSession && autoStartSession : !nextPlan.snapshot.lock)) }) }
    else setError(result.error)
  }
  const execute = async () => {
    if (loading || !plan) return
    setLoading(true); setError(null)
    try {
      if (plan && beforeApply) {
        setAwaitingConfirmation(true)
        if (!await beforeApply(plan)) return
        setAwaitingConfirmation(false)
      }
      await apply(plan)
    }
    catch { setError({ code: 'operationFailed', params: {} }) }
    finally { setAwaitingConfirmation(false); setPlan(null); setLoading(false) }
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
  const errorMessage = error ? t(`${scope === 'user' && ['identityConflict', 'pendingOperation'].includes(String(error.params.reason)) ? 'agentWrite.errors' : 'projectWrite.errors'}.${error.params.reason ?? 'writeFailed'}`, { defaultValue: t('projectWrite.errors.writeFailed'), path: formatPath(String(error.params.path ?? '')) }) : ''
  return <div className="project-write-controls">
    {error && createPortal(<ActionDialog title={t(error.params.reason === 'homeFolder' ? 'projectWrite.folderErrorTitle' : `${labels}.errorTitle`)} onClose={() => setError(null)}
      footer={<Button onClick={() => setError(null)}>{t(error.params.reason === 'homeFolder' ? 'projectWrite.folderErrorConfirm' : 'operationError.close')}</Button>}><p>{errorMessage}</p>{scope === 'user' && error.params.path && <code>{formatPath(String(error.params.path ?? ''))}</code>}</ActionDialog>, document.body)}
    {noChanges && createPortal(<ActionDialog title={t(`${labels}.noChangesTitle`)} onClose={() => setNoChanges(false)}
      footer={<Button onClick={() => { setNoChanges(false); onNoChanges?.() }}>{t('projectWrite.folderErrorConfirm')}</Button>}><p>{t(`${labels}.noChanges`)}</p></ActionDialog>, document.body)}
    <Button disabled={disabled || loading || !agentId || (!path ? !onMissingPath : !readyToPrepare)} onClick={() => void prepare()}><img src={star} alt="" />{t(loading ? 'projectWrite.working' : changeConfig ? 'projectWrite.apply' : 'newProject.create')}</Button>
    {plan && !awaitingConfirmation && createPortal(<PresetDialog title={t(conflicts.length ? 'projectWrite.conflictTitle' : creating ? 'projectWrite.createReview' : `${labels}.review`)} busy={loading} onClose={() => { setPlan(null); setConflictDecisions({}) }}
      footer={conflicts.length ? <><Button variant="secondary" disabled={loading} onClick={() => { setPlan(null); setConflictDecisions({}) }}>{t('newProject.cancel')}</Button><Button disabled={loading || conflicts.some((conflict) => !conflictDecisions[conflict.id])} onClick={() => void resolveConflicts()}>{t('projectWrite.conflictConfirm')}</Button></> : <><Button variant="secondary" disabled={loading} onClick={() => { setPlan(null); }}>{t('newProject.cancel')}</Button><Button disabled={loading} onClick={() => void execute()}>{t(loading ? 'projectWrite.working' : creating ? 'projectWrite.createConfirm' : 'projectWrite.confirm')}</Button></>}>
      {!conflicts.length && <p className="project-write-path">{formatPath(reviewPath ?? plan?.snapshot.input.path ?? path)}</p>}
      {conflicts.length > 0 && <div className="project-write-conflicts"><p className="project-write-conflicts__hint">{t('projectWrite.conflictExists')}</p>{conflicts.map((conflict) => <div className="project-write-conflict" key={conflict.id}><span title={formatPath(conflict.path)}>{t(`newProject.categories.${conflict.kind}`)}: {conflict.kind === 'mcp' || conflict.kind === 'plugin' ? conflict.path.split(': ').at(-1) : conflict.path.split(/[\\/]/).at(-1)}</span><div>{conflict.resolutions.map((resolution) => {
        const button = <Button disabled={loading} className={`project-write-conflict__option${conflictDecisions[conflict.id] === resolution ? ' is-selected' : ''}`} aria-pressed={conflictDecisions[conflict.id] === resolution} onClick={() => setConflictDecision(conflict.id, resolution)} variant="secondary">{t(`projectWrite.${resolution}`)}</Button>
        return resolution === 'append' ? <HoverInfo key={resolution} showOnFocus={false} content={t('projectWrite.appendHint')}>{button}</HoverInfo> : <span key={resolution}>{button}</span>
      })}</div></div>)}</div>}
      {!conflicts.length && <>
      <p>{t(creating ? 'projectWrite.createDescription' : `${labels}.description`)}</p>
      {plan && <ul>{changes.map((change) => <li key={change.kind}>
        {t(`newProject.categories.${change.kind}`)}: {[
          change.updated ? t('projectWrite.updateCount', { count: change.updated }) : '',
          change.added ? t('projectWrite.addCount', { count: change.added }) : '',
          change.adopted ? `manage ${change.adopted}` : '',
          change.removed ? t('projectWrite.removeCount', { count: change.removed }) : '',
          change.retained ? t('projectWrite.reapplyCount', { count: change.retained }) : '',
        ].filter(Boolean).join(', ')}
      </li>)}</ul>}
      {needsInitialSession && <div className="project-initial-session-option">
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
      </details>
      </>}
    </PresetDialog>, document.body)}
  </div>
}
