import { useState } from 'react'
import { useTranslation } from 'react-i18next'

export function ApiKeyValue({ maskedValue, value }: { maskedValue?: string; value: string | null }) {
  const { t } = useTranslation()
  const [revealed, setRevealed] = useState(false)
  // 明文仅存在于当前渲染与显示状态中，组件不负责持久化。 / Plaintext stays in the current render only; this component never persists it.
  const fallbackValue = maskedValue ?? maskApiKey(value)

  return (
    <span className="api-key-value">
      {value && <button
        aria-label={t(revealed ? 'scanReport.hideApiKey' : 'scanReport.revealApiKey')}
        className="api-key-toggle"
        aria-pressed={revealed}
        onClick={() => setRevealed((current) => !current)}
        title={t(revealed ? 'scanReport.hideApiKey' : 'scanReport.revealApiKey')}
        type="button"
      >
        <ApiKeyVisibilityIcon hidden={revealed} />
      </button>}
      <span className="api-key-text">{revealed ? value ?? fallbackValue : fallbackValue}</span>
    </span>
  )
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
  if (!value) return '—'
  if (value.length <= 4) return '•'.repeat(value.length)

  const visibleLength = Math.min(4, Math.floor((value.length - 1) / 2))
  const hiddenLength = value.length - visibleLength * 2
  return `${value.slice(0, visibleLength)}${'•'.repeat(hiddenLength)}${value.slice(-visibleLength)}`
}
