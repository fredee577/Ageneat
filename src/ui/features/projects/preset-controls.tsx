import { presetAgent } from '../../../domain/preset-scope'
import { useTranslation } from 'react-i18next'
import type { LibraryResource } from '../../../contracts/library'

const actionIcons = {
  update: new URL('../../../../asset/save.svg', import.meta.url).href,
  save: new URL('../../../../asset/sticky-note-plus.svg', import.meta.url).href,
}

function ActionIcon({ src }: { src: string }) {
  return <span className="preset-icon-button__icon" aria-hidden="true" style={{ maskImage: `url(${JSON.stringify(src)})`, WebkitMaskImage: `url(${JSON.stringify(src)})` }} />
}

export function PresetControls({ current, agentIcons, modified, busy, canUpdate, canSave, onUpdate, onSave }: {
  current: LibraryResource | null; agentIcons: Record<string, string>; modified: boolean; busy: boolean;
  canUpdate: boolean; canSave: boolean;
  onUpdate: () => void; onSave: () => void;
}) {
  const { t } = useTranslation()
  return <div className="project-preset">
    <span>{t('newProject.preset')}</span>
    <div className="preset-current" role="status" aria-label={t('preset.current')}>
        {current?.preset && <img alt="" src={presetAgent(current.preset) === 'all' ? new URL('../../../../asset/agentlogo/all.svg', import.meta.url).href : agentIcons[presetAgent(current.preset)]} />}
        <span className="preset-picker__value">
          {modified && <span className="preset-modified">({t('preset.modified')})</span>}
          <span className={`preset-picker__name${current ? '' : ' is-placeholder'}`} title={current?.name}>{current?.name ?? t('preset.none')}</span>
        </span>
    </div>
    <button className="preset-icon-button" type="button" disabled={!canUpdate || busy} title={t('preset.update')} aria-label={t('preset.update')} onClick={onUpdate}>
      <ActionIcon src={actionIcons.update} />
    </button>
    <button className="preset-icon-button" type="button" disabled={!canSave || busy} title={t(canSave ? 'preset.saveNew' : 'preset.requireSelection')} aria-label={t('preset.saveNew')} onClick={onSave}><ActionIcon src={actionIcons.save} /></button>
  </div>
}
