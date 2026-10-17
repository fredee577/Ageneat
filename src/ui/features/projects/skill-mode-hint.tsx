import type { ReactNode, RefObject } from 'react'
import { HoverInfo } from '../../components/hover-info'
import { DottedDivider } from '../../components/dotted-divider'

export function SkillModeHint({ children, anchorRef }: { children?: ReactNode; anchorRef?: RefObject<HTMLElement | null> }) {
  return <HoverInfo anchorRef={anchorRef} showOnFocus={false} content={<table className="hover-info__table">
    <thead><tr><th /><th>Copy</th><th>Symlink</th></tr></thead>
    <tbody>
      <tr className="hover-info__table-divider-row"><td colSpan={3}><DottedDivider className="hover-info__table-divider" /></td></tr>
      <tr><th>Best for</th><td>Custom changes</td><td>Direct reuse</td></tr>
      <tr><th>skill edits</th><td>Stay in project</td><td>Change library</td></tr>
      <tr><th>Library updates</th><td>Not synced</td><td>Reflected instantly</td></tr>
      <tr><th>Disk usage</th><td>Full copy</td><td>Minimal</td></tr>
    </tbody>
  </table>}>{children ?? <span>Symlink</span>}</HoverInfo>
}
