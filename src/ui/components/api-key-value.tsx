import { EmptyValue } from './empty-value'
import { useState, type ComponentProps } from 'react'
import { Input } from './form-controls'
import { copyText } from './copy-text'
import { StatusToast, useStatusToast } from './status-toast'
import { useTranslation } from 'react-i18next'

export function ApiKeyValue({ maskedValue, value, onValueChange, inputProps, loadValue }: {
  loadValue?: () => Promise<string>
  maskedValue?: string
  value: string | null
  onValueChange?: (value: string) => void
  inputProps?: Omit<ComponentProps<typeof Input>, 'value' | 'defaultValue' | 'onChange' | 'type'>
}) {
  const { t } = useTranslation()
  const [revealed, setRevealed] = useState(false)
  const [loadedValue, setLoadedValue] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const { notification, showToast, dismissToast } = useStatusToast()
  const readValue = async () => value ?? await loadValue!()
  const reveal = async () => {
    if (revealed) { setRevealed(false); setLoadedValue(null); setFeedback(''); return }
    setBusy(true); setFeedback('')
    try { setLoadedValue(await readValue()); setRevealed(true) }
    catch { setFeedback('apiKeyValue.failed') }
    finally { setBusy(false) }
  }
  const copy = async () => {
    setBusy(true); setFeedback('')
    try { await copyText(value ?? loadedValue ?? readValue); showToast(t('apiKeyValue.copied'), 'success') }
    catch { setFeedback('apiKeyValue.failed') }
    finally { setBusy(false) }
  }
  // 明文仅存在于当前渲染与显示状态中，组件不负责持久化。 / Plaintext stays in the current render only; this component never persists it.
  const fallbackValue = maskedValue ?? maskApiKey(value)

  if (onValueChange) {
    const masked = Boolean(value) && !revealed
    // 掩码只用于展示，输入与回调始终保留原值。 / Mask display only; edits and callbacks retain the raw value.
    return <span className={`api-key-value api-key-value--editable${masked ? ' is-masked' : ''}`}>
      {masked ? <span id={inputProps?.id} role="textbox" aria-readonly="true" aria-disabled={inputProps?.disabled}
        aria-label={inputProps?.['aria-label']} aria-describedby={inputProps?.['aria-describedby']} aria-invalid={inputProps?.['aria-invalid']} className={`form-control form-input${inputProps?.density === 'compact' ? ' form-input--compact' : ''} api-key-value__masked-field`}><MaskedKey text={fallbackValue} /></span>
        : <Input {...inputProps} autoComplete="new-password" type={revealed ? 'text' : 'password'} value={value ?? ''}
          onChange={event => { setRevealed(true); onValueChange(event.target.value) }}
          onBlur={event => { setRevealed(false); inputProps?.onBlur?.(event) }} />}
      <button className="api-key-toggle" type="button" disabled={inputProps?.disabled}
        aria-label={t(revealed ? 'apiKeyValue.hide' : 'apiKeyValue.reveal')} aria-pressed={revealed}
        onMouseDown={event => event.preventDefault()}
        onClick={() => setRevealed(current => !current)}><ApiKeyVisibilityIcon hidden={revealed} /></button>
    </span>
  }

  return (
    <span className={`api-key-value${revealed ? ' is-revealed' : ''}`}>
      {(value || loadValue) && <button
        aria-label={t(revealed ? 'apiKeyValue.hide' : 'apiKeyValue.reveal')}
        className="api-key-toggle"
        aria-pressed={revealed}
        disabled={busy}
        onClick={() => void reveal()}
        title={t(revealed ? 'apiKeyValue.hide' : 'apiKeyValue.reveal')}
        type="button"
      >
        <ApiKeyVisibilityIcon hidden={revealed} />
      </button>}
      <span className="api-key-value__content"><span className="api-key-text">{revealed ? value ?? loadedValue : <MaskedKey text={fallbackValue} />}</span>
      {(value || loadValue) && <button className="api-key-toggle api-key-copy" type="button" disabled={busy} aria-label={t('apiKeyValue.copy')} title={t('apiKeyValue.copy')} onClick={() => void copy()}><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></svg></button>}
      </span>
      {feedback && <span className="api-key-feedback" role="status">{t(feedback)}</span>}
      <StatusToast notification={notification} onDismiss={dismissToast} />
    </span>
  )
}

function MaskedKey({ text }: { text: string }) {
  if (text === '-') return <EmptyValue />
  return <span className="api-key-mask-content" aria-label={text}>{text.split(/(•+)/).map((part, index) => part.startsWith('•') ? <span className="api-key-dots" aria-hidden="true" key={index}>{Array.from(part, (_, dot) => <i key={dot} />)}</span> : <span aria-hidden="true" key={index}>{part}</span>)}</span>
}

function ApiKeyVisibilityIcon({ hidden }: { hidden: boolean }) {
  return hidden ? (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="m3 3 18 18" />
      <path d="M10.6 10.7a2 2 0 0 0 2.7 2.7" />
      <path d="M9.9 5.2A10.9 10.9 0 0 1 12 5c5.2 0 8.7 4.2 10 7-0.5 1.1-1.3 2.3-2.4 3.4" />
      <path d="M6.6 6.6C4.5 8 3.2 10.2 2 12c1.3 2.8 4.8 7 10 7 1.6 0 3.1-.4 4.3-1" />
    </svg>
  ) : (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

function maskApiKey(value: string | null): string {
  if (!value) return '-'
  if (value.length <= 4) return '•'.repeat(value.length)

  const visibleLength = Math.min(4, Math.floor((value.length - 1) / 2))
  const hiddenLength = value.length - visibleLength * 2
  return `${value.slice(0, visibleLength)}${'•'.repeat(hiddenLength)}${value.slice(-visibleLength)}`
}
