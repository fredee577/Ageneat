import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentSetting } from '../../../contracts/agent-settings'
import type { AgentSettingsServices } from '../../../application/agent-settings'
import type { AppError } from '../../../contracts/app-error'
import { Switch } from '../../components/switch'
import { Select } from '../../components/form-controls'
import { OperationErrorModal } from '../../components/operation-error-modal'

export function AgentSettings({ services }: { services: AgentSettingsServices }) {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<AgentSetting[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const alive = useRef(false), writing = useRef(false), generation = useRef(0)
  const refresh = useCallback(async () => {
    if (writing.current) return
    const request = ++generation.current
    setBusy(true)
    try {
      const result = await services.load()
      if (!alive.current || request !== generation.current) return
      setFailed(!result.ok)
      if (result.ok) setSettings(result.value)
      else setError(result.error)
    } catch { if (alive.current && request === generation.current) { setFailed(true); setError({ code: 'operationFailed', params: {} }) } }
    finally { if (alive.current && request === generation.current) setBusy(false) }
  }, [services])
  useEffect(() => {
    alive.current = true
    void refresh()
    const focus = () => { void refresh() }
    window.addEventListener('focus', focus)
    return () => { alive.current = false; generation.current++; window.removeEventListener('focus', focus) }
  }, [refresh])
  const update = async (id: string, value: boolean | string) => {
    if (writing.current || busy || failed || !settings) return
    writing.current = true
    const request = ++generation.current
    setBusy(true)
    try {
      const result = await services.save(id, value)
      if (!alive.current || request !== generation.current) return
      if (result.ok) setSettings(result.value)
      else setError(result.error)
    } catch { if (alive.current && request === generation.current) setError({ code: 'operationFailed', params: {} }) }
    finally { writing.current = false; if (alive.current && request === generation.current) setBusy(false) }
  }
  return <section className="agents-settings" aria-label={t('agentSettings.title')} aria-busy={busy}>
    <h2>{t('agentSettings.title')}</h2>
    {failed ? <button className="agents-details__retry" type="button" onClick={() => void refresh()}>{t('agentSettings.retry')}</button> : settings ? settings.map(setting => <div className="agents-settings__row" key={setting.id} title={t(setting.hintKey, setting.hintValues)}>
      <span>{t(setting.labelKey)}</span>
      {setting.control === 'toggle' ? <Switch label={t(setting.labelKey)} checked={setting.value === true} disabled={busy || setting.disabled} onCheckedChange={value => void update(setting.id, value)} /> : <Select label={t(setting.labelKey)} value={String(setting.value)} options={setting.options ?? []} disabled={busy || setting.disabled} onChange={value => void update(setting.id, value)} />}
    </div>) : <p role="status">{t('agentSettings.loading')}</p>}
    {error && <OperationErrorModal error={error} onClose={() => setError(null)} />}
  </section>
}
