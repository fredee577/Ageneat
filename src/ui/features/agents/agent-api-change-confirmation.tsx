import { formatPath } from '../../format-path'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { AgentApiPreview, ConfirmAgentApiChange } from '../../../contracts/agent-api-settings'
import { ActionDialog } from '../../components/action-dialog'
import { Button } from '../../components/button'
import { IconButton } from '../../components/icon-button'
import { copyText } from '../../components/copy-text'
import { StatusToast, useStatusToast } from '../../components/status-toast'
import { InstructionEditor } from '../../components/instruction-editor'

export function useAgentApiChangeConfirmation() {
  const { t } = useTranslation()
  const { notification, showToast, dismissToast } = useStatusToast()
  const copy = async (value: string) => {
    try { await copyText(value); showToast(t('agentApi.reviewCopied'), 'success') }
    catch { showToast(t('agentApi.reviewCopyFailed'), 'error') }
  }
  const [preview, setPreview] = useState<AgentApiPreview | null>(null)
  const [progress, setProgress] = useState<string | null>(null)
  const [tone, setTone] = useState<'neutral' | 'success' | 'error'>('neutral')
  const [working, setWorking] = useState(false)
  const completed = useRef<(() => void) | null>(null)
  const warning = useRef('')
  const report = (message: string, result: 'neutral' | 'success' | 'error' = 'neutral') => { warning.current = message; setTone(result); setProgress(message) }
  const tracked = useRef(false)
  const start = (message: string) => { tracked.current = true; warning.current = ''; setTone('neutral'); setPreview(null); setProgress(message); setWorking(true) }
  const finish = (message: string, result: 'success' | 'error' = 'success') => new Promise<void>(resolve => { setProgress(message); setTone(result); setWorking(false); completed.current = resolve })
  const [split, setSplit] = useState(0.5)
  const columns = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointerId: number; offset: number } | null>(null)
  const resize = (clientX: number) => {
    const bounds = columns.current?.getBoundingClientRect()
    if (!bounds) return
    const available = bounds.width - 16
    if (available < 72) return
    setSplit(Math.max(36, Math.min(available - 36, clientX - bounds.left - 8 - (drag.current?.offset ?? 0))) / available)
  }
  const pending = useRef<((confirmed: boolean) => void) | null>(null)
  useEffect(() => () => { pending.current?.(false); pending.current = null; completed.current?.() }, [])
  const settle = (confirmed: boolean) => { pending.current?.(confirmed); pending.current = null; setPreview(null); setProgress(null); completed.current?.(); completed.current = null; tracked.current = false }
  const confirm: ConfirmAgentApiChange = value => new Promise(resolve => { pending.current?.(false); pending.current = resolve; setSplit(0.5); setPreview(value); setWorking(false); if (tracked.current) setProgress(warning.current || null) })
  const dialog = (preview || progress) && createPortal(<ActionDialog className="modal-agent-api-change" modalClassName="modal--standard" title={t('agentApi.reviewTitle')} initialFocus="container" busy={working} onClose={() => settle(false)} footer={<><div className={`modal-agent-api-change__status is-${tone}`} role="status" aria-live="polite">{working && tone === 'neutral' && <span className="modal-agent-api-change__spinner" aria-hidden="true" />}{progress}</div><Button disabled={working || !!completed.current} variant="secondary" onClick={() => settle(false)}>{t('agentApi.reviewCancel')}</Button><Button disabled={working} onClick={() => { if (working) return; if (completed.current) { settle(true); return }; if (tracked.current) { const resolve = pending.current; if (!resolve) return; pending.current = null; resolve(true); setWorking(true); if (!warning.current) { setTone('neutral'); setProgress(t('agentApi.progressWriting')) } } else settle(true) }}>{t(completed.current ? 'apiKeyImport.close' : 'agentApi.reviewConfirm')}</Button></>}>
    {preview && <><p className="modal-agent-api-change__path">{/^(?:[\\/]|[A-Za-z]:)/.test(preview.path) ? formatPath(preview.path) : `~/${preview.path}`}</p>
    <div className="modal-agent-api-change__columns" ref={columns} style={{ gridTemplateColumns: `minmax(36px, ${split}fr) 16px minmax(36px, ${1 - split}fr)` }}><div className="modal-agent-api-change__column" role="group" aria-label={t('agentApi.reviewRemoved')}><span className="modal-agent-api-change__remove">{t('agentApi.reviewRemoved')}</span><div className="modal-agent-api-change__editor"><InstructionEditor language="json" lineWrapping={false} readOnly body={preview.removed} onChange={() => {}} onSave={() => {}} /><IconButton className="modal-agent-api-change__copy" iconSrc="/asset/copy.svg" label={t('agentApi.reviewCopy')} title={t('agentApi.reviewCopy')} onClick={() => void copy(preview.removed)} /></div></div><div
      className="modal-agent-api-change__splitter"
      role="separator" aria-orientation="vertical" aria-label={t('agentApi.reviewResize')}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(split * 100)} tabIndex={0}
      onPointerDown={event => {
        if (event.button !== 0) return
        event.preventDefault()
        const bounds = event.currentTarget.getBoundingClientRect()
        drag.current = { pointerId: event.pointerId, offset: event.clientX - bounds.left - bounds.width / 2 }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => { if (drag.current?.pointerId === event.pointerId) resize(event.clientX) }}
      onPointerUp={event => { if (drag.current?.pointerId === event.pointerId) { drag.current = null; event.currentTarget.releasePointerCapture(event.pointerId) } }}
      onPointerCancel={() => { drag.current = null }}
      onLostPointerCapture={() => { drag.current = null }}
      onDoubleClick={() => setSplit(0.5)}
      onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        const width = (columns.current?.clientWidth ?? 0) - 16
        if (width >= 72) setSplit(current => Math.max(36 / width, Math.min(1 - 36 / width, current + (event.key === 'ArrowLeft' ? -20 : 20) / width)))
      }}
    /><div className="modal-agent-api-change__column" role="group" aria-label={t('agentApi.reviewWritten')}><span className="modal-agent-api-change__write">{t('agentApi.reviewWritten')}</span><div className="modal-agent-api-change__editor"><InstructionEditor language="json" lineWrapping={false} readOnly body={preview.written} onChange={() => {}} onSave={() => {}} /><IconButton className="modal-agent-api-change__copy" iconSrc="/asset/copy.svg" label={t('agentApi.reviewCopy')} title={t('agentApi.reviewCopy')} onClick={() => void copy(preview.written)} /></div></div></div>
    </>}
    <StatusToast notification={notification} onDismiss={dismissToast} />
  </ActionDialog>, document.body)
  return { confirm, dialog, start, finish, report, complete: () => settle(true), showPreview: setPreview }
}
