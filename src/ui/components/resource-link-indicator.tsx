import { formatPath } from '../format-path'
import { useTranslation } from 'react-i18next'
import { isLibraryLinkTarget } from '../../application/resource-link'
import { HoverInfo } from './hover-info'

const unlinkIcon = new URL('../../../asset/unlink.svg', import.meta.url).href
const linkIcon = new URL('../../../asset/link.svg', import.meta.url).href

export function ResourceLinkIndicator({ target, unlink = false }: { target?: string; unlink?: boolean }) {
  const { t } = useTranslation()
  if (!target) return null
  const path = target.startsWith('.ageneat/library/') ? `~/${target}` : formatPath(target)
  const label = `${t('resourcePreview.linkTarget')}: ${path}`
  const icon = unlink ? unlinkIcon : linkIcon
  const iconStyle = { maskImage: `url("${icon}")`, WebkitMaskImage: `url("${icon}")` }
  return <HoverInfo fitViewport content={<span className="resource-link-tooltip"><span aria-hidden="true" className="resource-link-tooltip__icon" style={iconStyle} /><span className="resource-link-tooltip__path">{path}</span></span>}><span className={`resource-link-indicator${isLibraryLinkTarget(target) ? '' : ' is-external'}`} tabIndex={0} aria-label={label} style={{ maskImage: `url("${icon}")`, WebkitMaskImage: `url("${icon}")` }} /></HoverInfo>
}
