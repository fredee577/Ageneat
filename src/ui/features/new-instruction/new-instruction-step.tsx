import { EmptyValue } from '../../components/empty-value'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { applyNewInstruction } from '../../../application/new-instruction-apply'
import { formatFileSize } from '../../formatters/file-size'
import { estimateTokensFromBytes } from '../../../domain/token-estimate'
import { composeNewInstruction } from '../../../application/new-instruction-compose'
import { newInstructionPresets, type NewInstructionGroupId, type NewInstructionLanguage } from '../../../domain/new-instruction-preset'
import type { PreparedNewInstructionTarget } from '../../../contracts/new-instruction'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import type { NativeApplyNewInstructionResult, NativePrepareNewInstructionResult } from '../../../contracts/new-instruction'
import type { AppError } from '../../../contracts/app-error'
import type { NativeGateway } from '../../../application/ports/native-gateway'
import { Button } from '../../components/button'
import { Checkbox, textInputBehavior } from '../../components/form-controls'
import { Modal } from '../../components/modal'
import { OperationErrorModal } from '../../components/operation-error-modal'

const groupIds: readonly NewInstructionGroupId[] = ['communication', 'constraints', 'additional']
type EditorMode = 'preset' | 'customEditing' | 'customAwaitingReset'

export function NewInstructionStep({
  onComplete,
  onPrepare,
  onSkip,
  nativeGateway,
}: {
  onComplete: (result: { writtenAgentIds: import('../../../domain/agent').AgentId[] }) => void | Promise<void>
  onPrepare: () => Promise<GatewayResult<NativePrepareNewInstructionResult>>
  onSkip: () => void | Promise<void>
  nativeGateway: NativeGateway
}) {
  const { t } = useTranslation()
  const [language, setLanguage] = useState<NewInstructionLanguage>('followUser')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [lastAddedId, setLastAddedId] = useState<string | null>(null)
  const [editorMode, setEditorMode] = useState<EditorMode>('preset')
  const [customContent, setCustomContent] = useState('')
  const [customEntryContent, setCustomEntryContent] = useState('')
  const [pendingPresetChange, setPendingPresetChange] = useState<(() => void) | null>(null)
  const [targets, setTargets] = useState<PreparedNewInstructionTarget[]>([])
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const [showConfirm, setShowConfirm] = useState(false)
  const [isPreparing, setPreparing] = useState(true)
  const [isApplying, setApplying] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const editorRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    void onPrepare().then((result) => {
      setPreparing(false)
      if (!result.ok) {
        setError(result.error)
        return
      }
      setTargets(result.value.targets)
      setSelectedPaths(result.value.targets.filter((target) => target.state !== 'present').map((target) => target.originalPath))
    })
  }, [onPrepare])

  useEffect(() => {
    if (editorMode !== 'customEditing') return
    const frame = window.requestAnimationFrame(() => {
      editorRef.current?.focus()
      const length = editorRef.current?.value.length ?? 0
      editorRef.current?.setSelectionRange(length, length)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [editorMode])

  const selectedPresets = useMemo(() => newInstructionPresets.filter((preset) => selectedIds.includes(preset.id)), [selectedIds])
  const composition = useMemo(() => composeNewInstruction(language, selectedPresets, targets[0]?.fileName), [language, selectedPresets, targets])
  const isCustomMode = editorMode !== 'preset'
  const content = isCustomMode ? customContent : composition.content
  const bytes = new TextEncoder().encode(content).byteLength
  const estimatedTokens = estimateTokensFromBytes(bytes)
  const meterState = estimatedTokens <= 1000 ? 'safe' : estimatedTokens <= 2000 ? 'warning' : 'danger'

  const requestPresetChange = (change: () => void) => {
    if (editorMode === 'customEditing') return
    if (editorMode === 'customAwaitingReset' && customContent !== customEntryContent) {
      setPendingPresetChange(() => change)
      return
    }
    setEditorMode('preset')
    change()
  }

  const togglePreset = (id: string, groupId: NewInstructionGroupId) => {
    const isSingle = groupId === 'communication'
    setSelectedIds((current) => {
      const next = current.includes(id)
        ? current.filter((value) => value !== id)
        : isSingle
          ? [...current.filter((value) => newInstructionPresets.find((preset) => preset.id === value)?.groupId !== groupId), id]
          : [...current, id]
      setLastAddedId(next.includes(id) && !current.includes(id) ? id : (lastAddedId === id ? null : lastAddedId))
      return next
    })
  }

  const startCustomEdit = () => {
    setCustomContent(content)
    setCustomEntryContent(content)
    setEditorMode('customEditing')
    setLastAddedId(null)
  }

  const submit = async () => {
    const selectedTargets = targets.filter((target) => selectedPaths.includes(target.originalPath))
    if (!content.trim() || selectedTargets.length === 0) return
    setApplying(true)
    setError(null)
    const result = await applyNewInstruction(content, selectedTargets, nativeGateway)
    if (!result.ok) {
      setApplying(false)
      setError(result.error)
      return
    }
    setShowConfirm(false)
    await onComplete({ writtenAgentIds: result.value.writtenAgentIds })
    setApplying(false)
  }

  return <section className="new-instruction-step">
    <header className="new-instruction-heading">
      <h1>{t('newInstruction.title')}</h1>
      <p>{t('newInstruction.description')}</p>
    </header>
    <div className="new-instruction-layout">
      <section className={`new-instruction-preview${editorMode === 'customEditing' ? ' highlight-pulse' : ''}`}>
        {editorMode === 'customEditing'
          ? <textarea {...textInputBehavior} aria-label={t('newInstruction.customEditor')} onChange={(event) => setCustomContent(event.target.value)} ref={editorRef} value={customContent} />
          : editorMode === 'customAwaitingReset'
            ? <div aria-label={t('newInstruction.preview')} className="new-instruction-preview-content"><p>{customContent}</p></div>
          : <div aria-label={t('newInstruction.preview')} className="new-instruction-preview-content">
              {composition.blocks.map((block) => <p className={block.id === lastAddedId ? 'is-last-added' : ''} key={block.id}>{block.id === 'target-file' ? `# ${t('newInstruction.mainInstructionFile')}` : block.text}</p>)}
            </div>}
        <footer>
          <span className={`new-instruction-meter is-${meterState}`}>{formatFileSize(bytes)} <i /> {t('newInstruction.estimatedTokens', { count: estimatedTokens })}</span>
          {editorMode === 'preset' && <Button className="new-instruction-edit" onClick={startCustomEdit}>{t('newInstruction.customEdit')}</Button>}
          {editorMode === 'customEditing' && <Button className="new-instruction-edit" onClick={() => setEditorMode('customAwaitingReset')}>{t('newInstruction.exitCustomEdit')}</Button>}
          {editorMode === 'customAwaitingReset' && <Button className="new-instruction-edit" onClick={() => setEditorMode('customEditing')}>{t('newInstruction.customEdit')}</Button>}
        </footer>
      </section>
      <section aria-disabled={editorMode === 'customEditing'} className={`new-instruction-options${editorMode === 'customEditing' ? ' is-disabled' : ''}`}>
        <OptionGroup required selectionMode="single" title={t('newInstruction.language')}>
          {(['followUser', 'enUS', 'zhCN'] as const).map((value) => <OptionControl checked={language === value} key={value} label={t(`newInstruction.languages.${value}`)} name="instruction-language" onChange={() => requestPresetChange(() => setLanguage(value))} selectionMode="single" />)}
        </OptionGroup>
        {groupIds.map((groupId) => {
          const selectionMode = groupId === 'communication' ? 'single' as const : 'multiple' as const
          return <OptionGroup key={groupId} selectionMode={selectionMode} title={t(`newInstruction.groups.${groupId}`)}>
          {newInstructionPresets.filter((preset) => preset.groupId === groupId).map((preset) => <OptionControl allowEmpty={groupId === 'communication'} checked={selectedIds.includes(preset.id)} key={preset.id} label={preset.label.enUS} name={`instruction-${groupId}`} onChange={() => requestPresetChange(() => togglePreset(preset.id, groupId))} selectionMode={selectionMode} />)}
        </OptionGroup>
        })}
      </section>
    </div>
    {error && <OperationErrorModal error={error} onClose={() => setError(null)} />}
    <footer className="new-instruction-actions">
      <Button className="new-instruction-skip" disabled={isApplying} onClick={async () => { setApplying(true); try { await onSkip() } finally { setApplying(false) } }} variant="secondary">{t('newInstruction.skip')}</Button>
      <Button className="new-instruction-apply" disabled={isPreparing || isApplying || !content.trim()} onClick={() => setShowConfirm(true)}><img alt="" src="/asset/shiningstar.svg" />{t('newInstruction.apply')}</Button>
    </footer>
    {showConfirm && <ConfirmDialog
      applying={isApplying}
      contentBytes={bytes}
      contentTokens={estimatedTokens}
      onCancel={() => setShowConfirm(false)}
      onSubmit={() => void submit()}
      selectedPaths={selectedPaths}
      setSelectedPaths={setSelectedPaths}
      targets={targets}
    />}
    {pendingPresetChange && <ResetCustomContentDialog
      onCancel={() => {
        setPendingPresetChange(null)
        setEditorMode('customEditing')
      }}
      onContinue={() => {
        const change = pendingPresetChange
        setPendingPresetChange(null)
        setEditorMode('preset')
        change()
      }}
    />}
  </section>
}

function OptionGroup({ children, required = false, selectionMode, title }: { children: ReactNode, required?: boolean, selectionMode: 'single' | 'multiple', title: string }) {
  return <div className={`new-instruction-option-group is-${selectionMode}`}><h2>{title}{required && <span aria-label={tRequiredLabel}>*</span>}</h2><div>{children}</div></div>
}

const tRequiredLabel = 'required'

function OptionControl({ allowEmpty = false, checked, label, name, onChange, selectionMode }: { allowEmpty?: boolean, checked: boolean, label: string, name: string, onChange: () => void, selectionMode: 'single' | 'multiple' }) {
  return <label className={`new-instruction-option is-${selectionMode}${checked ? ' is-active' : ''}`}>
    {selectionMode === 'single'
      ? <input checked={checked} name={name} onChange={onChange} onClick={allowEmpty && checked ? (event) => {
          event.preventDefault()
          onChange()
        } : undefined} type="radio" />
      : <Checkbox checked={checked} name={name} onChange={onChange} />}
    <span>{label}</span>
  </label>
}

function ConfirmDialog({ applying, contentBytes, contentTokens, onCancel, onSubmit, selectedPaths, setSelectedPaths, targets }: {
  applying: boolean
  contentBytes: number
  contentTokens: number
  onCancel: () => void
  onSubmit: () => void
  selectedPaths: readonly string[]
  setSelectedPaths: (paths: string[]) => void
  targets: readonly PreparedNewInstructionTarget[]
}) {
  const { t } = useTranslation()
  return <Modal
    className="modal-instruction-write-confirm"
    footer={<><Button className="new-instruction-cancel" disabled={applying} onClick={onCancel} variant="secondary">{t('newInstruction.cancel')}</Button><Button className="new-instruction-apply" disabled={applying || selectedPaths.length === 0} onClick={onSubmit}><img alt="" src="/asset/shiningstar.svg" />{t('newInstruction.apply')}</Button></>}
    title={t('newInstruction.confirm.title')}
    titleId="modal-instruction-write-confirm-title"
  >
      <div className="modal-instruction-write-confirm-row is-header"><span>{t('newInstruction.confirm.fileName')}</span><span>{t('newInstruction.confirm.from')}</span><span>{t('newInstruction.confirm.action')}</span><span>{t('newInstruction.confirm.current')}</span><span>{t('newInstruction.confirm.updated')}</span></div>
      {targets.map((target) => {
        const selected = selectedPaths.includes(target.originalPath)
        const current = target.state === 'missing'
          ? <EmptyValue />
          : target.state === 'empty'
            ? t('newInstruction.confirm.empty')
            : formatSizeAndTokens(target.currentBytes, target.currentEstimatedTokens)
        return <label className="modal-instruction-write-confirm-row" key={target.originalPath}>
          <span><Checkbox checked={selected} onChange={() => setSelectedPaths(selected ? selectedPaths.filter((path) => path !== target.originalPath) : [...selectedPaths, target.originalPath])} />{target.fileName}</span>
          <span>{target.agentId === 'claude' ? 'claude' : target.agentId}</span>
          <span>{target.state === 'present' ? t('newInstruction.confirm.replace') : t('newInstruction.confirm.new')}</span>
          <span>{current}</span>
          <span>{formatSizeAndTokens(contentBytes, contentTokens)}</span>
        </label>
      })}
  </Modal>
}

function formatSizeAndTokens(bytes: number, tokens: number): string {
  return `${formatFileSize(bytes).replace(' ', '').toLowerCase()} ${tokens}tokens`
}

function ResetCustomContentDialog({ onCancel, onContinue }: { onCancel: () => void, onContinue: () => void }) {
  const { t } = useTranslation()
  return <Modal
    className="modal-instruction-reset"
    footer={<><Button className="new-instruction-cancel" onClick={onCancel} variant="secondary">{t('newInstruction.cancel')}</Button><Button className="new-instruction-apply" onClick={onContinue}>{t('newInstruction.continue')}</Button></>}
    title={t('newInstruction.resetCustomContent')}
    titleId="new-instruction-reset-title"
  />
}
