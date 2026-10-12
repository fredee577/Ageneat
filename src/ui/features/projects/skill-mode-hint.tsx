import type { ReactNode, RefObject } from 'react'
import { HoverInfo } from '../../components/hover-info'

export function SkillModeHint({ children, anchorRef }: { children?: ReactNode; anchorRef?: RefObject<HTMLElement | null> }) {
  return <HoverInfo anchorRef={anchorRef} showOnFocus={false} content={<table className="hover-info__table">
    <thead><tr><th /><th>Copy</th><th>Symlink</th></tr></thead>
    <tbody>
      <tr><th>Customization</th><td>Independent</td><td>Changes Library</td></tr>
      <tr><th>Library updates</th><td>Not synced</td><td>Auto-synced</td></tr>
      <tr><th>Disk usage</th><td>Full copy</td><td>Minimal</td></tr>
    </tbody>
  </table>}>{children ?? <span>Symlink</span>}</HoverInfo>
}
