import type { ReactNode, RefObject } from 'react'
import { HoverInfo } from '../../components/hover-info'
import { DottedDivider } from '../../components/dotted-divider'
import { useTranslation } from 'react-i18next'

export function SkillModeHint({ children, anchorRef }: { children?: ReactNode; anchorRef?: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation()
  return <HoverInfo anchorRef={anchorRef} showOnFocus={false} content={<table className="hover-info__table">
    <thead><tr><th /><th>{t('skillModeHint.copy')}</th><th>{t('skillModeHint.symlink')}</th></tr></thead>
    <tbody>
      <tr className="hover-info__table-divider-row"><td colSpan={3}><DottedDivider className="hover-info__table-divider" /></td></tr>
      <tr><th>{t('skillModeHint.bestFor')}</th><td>{t('skillModeHint.customChanges')}</td><td>{t('skillModeHint.directReuse')}</td></tr>
      <tr><th>{t('skillModeHint.skillEdits')}</th><td>{t('skillModeHint.stayInProject')}</td><td>{t('skillModeHint.changeLibrary')}</td></tr>
      <tr><th>{t('skillModeHint.libraryUpdates')}</th><td>{t('skillModeHint.notSynced')}</td><td>{t('skillModeHint.reflectedInstantly')}</td></tr>
      <tr><th>{t('skillModeHint.diskUsage')}</th><td>{t('skillModeHint.fullCopy')}</td><td>{t('skillModeHint.minimal')}</td></tr>
    </tbody>
  </table>}>{children ?? <span>{t('skillModeHint.symlink')}</span>}</HoverInfo>
}
