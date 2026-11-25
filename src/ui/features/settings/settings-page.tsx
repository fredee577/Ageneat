import { Switch } from '../../components/switch'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StatusToast, useStatusToast } from '../../components/status-toast'
import { Select } from '../../components/form-controls'
import { ResourcePreviewSection } from '../../components/resource-preview-section'
import type { Preferences } from '../../../contracts/preferences'
import type { GatewayResult } from '../../../application/ports/native-gateway'

export interface SettingsPageProps {
  preferences: Preferences | null
  error: boolean
  onRetry: () => void
  onSave: (preferences: Preferences) => Promise<GatewayResult<Preferences>>
}
export function SettingsPage({ preferences, error, onRetry, onSave }: SettingsPageProps) {
  const { t } = useTranslation()
  const [active, setActive] = useState('general')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const { notification, showToast, dismissToast } = useStatusToast()
  const update = async (change: Partial<Preferences>) => {
    if (!preferences || saving) return
    setSaving(true); setMessage(''); dismissToast()
    try {
      const result = await onSave({ ...preferences, ...change })
      if (result.ok) showToast(t('settingsPage.saved', { lng: result.value.locale }), 'success')
      else setMessage('settingsPage.saveFailed')
    } catch { setMessage('settingsPage.saveFailed') }
    finally { setSaving(false) }
  }
  const jump = (id: string) => {
    setActive(id)
    document.getElementById(`settings-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  return <><StatusToast notification={notification} onDismiss={dismissToast} /><section className="settings-layout" aria-label={t('settingsPage.title')}>
    <nav className="settings-sidebar" aria-label={t('settingsPage.categories')}>
      <h1><img src={new URL('../../../../asset/settings.svg', import.meta.url).href} alt="" />{t('settingsPage.title')}</h1>
      {[['general', t('settingsPage.general')], ['ui', t('settingsPage.ui')], ['management', t('settingsPage.management')], ['project', t('settingsPage.project')], ['configuration', t('settingsPage.configuration')]].map(([id, label]) => <button key={id} type="button" aria-current={active === id ? 'location' : undefined} onClick={() => jump(id)}>{label}</button>)}
    </nav>
    <div className="settings-content">
      {error ? <p role="alert">{t('settingsPage.loadFailed')} <button onClick={onRetry}>{t('settingsPage.retry')}</button></p> : !preferences ? <p role="status">{t('settingsPage.loading')}</p> : <>
        <section id="settings-general" className="settings-section">
          <ResourcePreviewSection title={t('settingsPage.general')} />
          <div className="settings-row"><span className="settings-row__label">{t('settingsPage.language')}</span><Select label={t('settingsPage.language')} value={preferences.locale} disabled={saving} onChange={value => void update({ locale: value as Preferences['locale'] })} options={[{ value: 'en-US', label: 'English' }, { value: 'zh-CN', label: '简体中文' }]} /></div>
          <div className="settings-row"><span className="settings-row__label">{t('settingsPage.frequency')}</span><Select label={t('settingsPage.frequency')} value={preferences.cliVersionFrequency} disabled={saving} onChange={value => void update({ cliVersionFrequency: value as Preferences['cliVersionFrequency'] })} options={[{ value: 'daily', label: t('settingsPage.daily') }, { value: 'weekly', label: t('settingsPage.weekly') }, { value: 'never', label: t('settingsPage.never') }]} /></div>
        </section>
        <section id="settings-ui" className="settings-section">
          <ResourcePreviewSection title={t('settingsPage.ui')} />
          <div className="settings-row"><div><span className="settings-row__label">{t('settingsPage.useSystemFont')}</span><p>{t('settingsPage.useSystemFontHint')}</p></div><Switch label={t('settingsPage.useSystemFont')} checked={preferences.useSystemFont} disabled={saving} onCheckedChange={value => void update({ useSystemFont: value })} /></div>
          <div className="settings-row"><span className="settings-row__label">{t('settingsPage.markdownPreviewMode')}</span><Select label={t('settingsPage.markdownPreviewMode')} value={preferences.markdownPreviewMode} disabled={saving} onChange={value => void update({ markdownPreviewMode: value as Preferences['markdownPreviewMode'] })} options={[{ value: 'source', label: t('settingsPage.markdownSource') }, { value: 'rendered', label: t('settingsPage.markdownRendered') }]} /></div>
        </section>
        <section id="settings-management" className="settings-section">
          <ResourcePreviewSection title={t('settingsPage.management')} />
          <div className="settings-row"><div><span className="settings-row__label">{t('settingsPage.autoImportResources')}</span><p>{t('settingsPage.autoImportResourcesHint')}</p><table className="settings-management-scope">
            <thead><tr><th scope="col">{t('settingsPage.managementScope')}</th><th scope="col">Auto import</th></tr></thead>
            <tbody><tr><td>Project</td><td>Skill、MCP</td></tr><tr><td>Agent</td><td>Skill、MCP</td></tr><tr><td>.agents/skills</td><td>Skill</td></tr></tbody>
          </table></div><Switch label={t('settingsPage.autoImportResources')} checked={preferences.autoImportProjectResources} disabled={saving} onCheckedChange={value => void update({ autoImportProjectResources: value })} /></div>
          <div className="settings-row"><div><span className="settings-row__label">{t('settingsPage.autoRelinkSkills')}</span><p>{t('settingsPage.autoRelinkSkillsHint')}</p><p>{t('settingsPage.autoRelinkSkillsScope')}</p></div><Switch label={t('settingsPage.autoRelinkSkills')} checked={preferences.autoRelinkSkills} disabled={saving} onCheckedChange={value => void update({ autoRelinkSkills: value })} /></div>
          <div className="settings-row"><div><span className="settings-row__label">{t('settingsPage.autoManageResources')}</span><p>{t('settingsPage.autoManageResourcesHint')}</p><table className="settings-management-scope">
            <thead><tr><th scope="col">{t('settingsPage.managementScope')}</th><th scope="col">Auto manage</th></tr></thead>
            <tbody><tr><td>Project</td><td>Skill、MCP、Plugin</td></tr><tr><td>Agent</td><td>Skill、MCP</td></tr><tr><td>.agents/skills</td><td>Skill</td></tr></tbody>
          </table></div><Switch label={t('settingsPage.autoManageResources')} checked={preferences.autoManageProjectResources} disabled={saving} onCheckedChange={value => void update({ autoManageProjectResources: value })} /></div>
          <div className="settings-row"><div><span className="settings-row__label">{t('settingsPage.showModifiedStatusInOverview')}</span><p>{t('settingsPage.showModifiedStatusInOverviewHint')}</p></div><Switch label={t('settingsPage.showModifiedStatusInOverview')} checked={preferences.showModifiedStatusInOverview} disabled={saving} onCheckedChange={value => void update({ showModifiedStatusInOverview: value })} /></div>
        </section>
        <section id="settings-project" className="settings-section">
          <ResourcePreviewSection title={t('settingsPage.project')} />
          <div className="settings-row"><div><span className="settings-row__label">{t('settingsPage.projectTimeRange')}</span><p>{t('settingsPage.projectTimeRangeHint')}</p></div><Select label={t('settingsPage.projectTimeRange')} value={preferences.projectTimeRange} disabled={saving} onChange={value => void update({ projectTimeRange: value as Preferences['projectTimeRange'] })} options={(['all', 'oneMonth', 'threeMonths', 'sixMonths', 'oneYear'] as const).map(value => ({ value, label: t(`settingsPage.projectTimeRanges.${value}`) }))} /></div>
          <div className="settings-row settings-highlight-group">
          <span className="settings-row__label">{t('settingsPage.highlightTitle')}</span>
          {(['highlight1', 'highlight2'] as const).map(level => <div className="settings-highlight-row" key={level}>
            <div className="settings-highlight-previews">{(['dark', 'light'] as const).map(background => <div key={background} className={`settings-highlight-preview is-${background}`}><span className={`project-highlight--${preferences.projectHighlightStyles[level]}`}>{t('settingsPage.projectPreview')}</span></div>)}</div>
            <div className="settings-highlight-control"><span>{t(`projects.${level}`)}</span><Select label={t(`projects.${level}`)} value={preferences.projectHighlightStyles[level]} disabled={saving} onChange={value => void update({ projectHighlightStyles: { ...preferences.projectHighlightStyles, [level]: value } })} options={(['bold', 'green', 'red', 'rainbow', 'shimmer', 'gradient', 'blink'] as const).map(style => ({ value: style, label: t(`settingsPage.highlightStyles.${style}`) }))} /></div>
          </div>)}
          </div>
        </section>
        <section id="settings-configuration" className="settings-section">
          <ResourcePreviewSection title={t('settingsPage.configuration')} />
          <div className="settings-row"><div><span className="settings-row__label">{t('settingsPage.skillMode')}</span><p>{preferences.skillWriteMode === 'symlink' ? t('settingsPage.symlinkHint') : t('settingsPage.copyHint')}</p></div><Select label={t('settingsPage.skillMode')} value={preferences.skillWriteMode} disabled={saving} onChange={value => void update({ skillWriteMode: value as Preferences['skillWriteMode'] })} options={[{ value: 'symlink', label: t('settingsPage.symlink') }, { value: 'copy', label: t('settingsPage.copy') }]} /></div>
        </section>
        <p className="settings-status" role="status">{saving ? t('settingsPage.saving') : message ? t(message) : ''}</p>
      </>}
    </div>
  </section></>
}
