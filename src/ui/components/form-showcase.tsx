import { useState } from 'react'
import { useTranslation } from 'react-i18next'

export function FormShowcase() {
  const { t } = useTranslation()
  const [workspaceName, setWorkspaceName] = useState(t('form.workspaceNameValue'))
  const [mode, setMode] = useState('project')
  const [notifications, setNotifications] = useState(true)
  const [tags, setTags] = useState([t('form.resourceTagMcp'), t('form.resourceTagSkill')])

  const removeTag = (tag: string) => setTags((current) => current.filter((item) => item !== tag))

  return (
    <div className="form-showcase">
      <label className="field field-wide">
        <span>{t('form.workspaceName')}</span>
        <input onChange={(event) => setWorkspaceName(event.target.value)} value={workspaceName} />
      </label>
      <label className="field field-search">
        <span>{t('form.searchResources')}</span>
        <span className="input-with-icon">
          <span aria-hidden="true">⌕</span>
          <input placeholder={t('form.searchPlaceholder')} />
          <kbd>⌘ K</kbd>
        </span>
      </label>
      <label className="field">
        <span>{t('form.defaultAgent')}</span>
        <span className="select-wrap">
          <select defaultValue="claude">
            <option value="claude">{t('form.claudeCode')}</option>
            <option value="codex">{t('form.codexCli')}</option>
            <option value="pi">{t('form.piAgent')}</option>
          </select>
        </span>
      </label>
      <div className="field">
        <span>{t('form.scope')}</span>
        <div className="radio-row" role="radiogroup" aria-label={t('form.scope')}>
          <label>
            <input checked={mode === 'project'} name="scope" onChange={() => setMode('project')} type="radio" />
            <span>{t('form.project')}</span>
          </label>
          <label>
            <input checked={mode === 'user'} name="scope" onChange={() => setMode('user')} type="radio" />
            <span>{t('form.user')}</span>
          </label>
        </div>
      </div>
      <label className="field field-wide">
        <span>{t('form.description')}</span>
        <textarea defaultValue={t('form.descriptionValue')} rows={3} />
      </label>
      <div className="field field-wide">
        <span>{t('form.resourceTags')}</span>
        <div className="tag-input" role="group" aria-label={t('form.resourceTags')}>
          {tags.map((tag) => (
            <button className="tag" key={tag} onClick={() => removeTag(tag)} type="button">
              {tag} <span aria-hidden="true">×</span>
            </button>
          ))}
          <input aria-label={t('form.addTag')} placeholder={t('form.addTag')} onKeyDown={(event) => {
            if (event.key === 'Enter' && event.currentTarget.value.trim()) {
              event.preventDefault()
              setTags((current) => [...current, event.currentTarget.value.trim()])
              event.currentTarget.value = ''
            }
          }} />
        </div>
      </div>
      <div className="switch-row field-wide">
        <div>
          <span className="field-label">{t('form.notifications')}</span>
          <p>{t('form.notificationsDescription')}</p>
        </div>
        <button
          aria-checked={notifications}
          className={`switch ${notifications ? 'is-on' : ''}`}
          onClick={() => setNotifications((current) => !current)}
          role="switch"
          type="button"
        >
          <span />
        </button>
      </div>
    </div>
  )
}
