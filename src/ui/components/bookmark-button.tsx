import bookmark from '../../../asset/bookmark.svg?raw'

export function BookmarkButton({ pinned, disabled = false, onClick, name }: { pinned: boolean; disabled?: boolean; onClick: () => void; name: string }) {
  const label = `${pinned ? 'Unpin' : 'Pin'} ${name}`
  return <button type="button" className={`bookmark-button${pinned ? ' is-pinned' : ''}`} disabled={disabled} aria-label={label} title={label} aria-pressed={pinned} onClick={onClick}><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: bookmark }} /></button>
}
