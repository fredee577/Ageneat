import { Button } from './button'
import type { LocalFileReference } from '../../contracts/local-file-action'

export type ConflictResolution = 'new' | 'remove' | 'replace'

export interface ConflictParticipant {
  name: string
  path: string
  revealReference?: LocalFileReference
  source: string
}

export interface ConflictCheckItem {
  candidate: ConflictParticipant
  id: string
  kind: 'mcp' | 'skill'
  newName: string
  reason: string
  reference: ConflictParticipant
  resolution?: ConflictResolution
}

export function ConflictCheck({
  items,
  onConfirm,
  onNewNameChange,
  onReveal,
  onResolutionChange,
}: {
  items: readonly ConflictCheckItem[]
  onConfirm: () => void
  onNewNameChange: (id: string, name: string) => void
  onReveal?: (reference: LocalFileReference) => void
  onResolutionChange: (id: string, resolution: ConflictResolution) => void
}) {
  const groups = groupConflictItems(items)
  const canConfirm = items.length > 0 && items.every((item) => item.resolution && (item.resolution !== 'new' || item.newName.trim()))

  return <div className="conflict-check">
    {groups.map(([kind, group]) => <section className="conflict-check__group" key={kind}>
      <h3><span aria-hidden="true" className="conflict-check__marker">·</span>{kind.toUpperCase()} CONFLICT <span className="conflict-check__count">x {group.length}</span></h3>
      <div className="conflict-check__cards">
        {group.map((item) => <ConflictCard
          item={item}
          key={item.id}
          onNewNameChange={onNewNameChange}
          onReveal={onReveal}
          onResolutionChange={onResolutionChange}
        />)}
      </div>
    </section>)}
    <div className="conflict-check__footer">
      <Button className="conflict-check__confirm" disabled={!canConfirm} onClick={onConfirm}>Confirm</Button>
    </div>
  </div>
}

function ConflictCard({
  item,
  onNewNameChange,
  onReveal,
  onResolutionChange,
}: {
  item: ConflictCheckItem
  onNewNameChange: (id: string, name: string) => void
  onReveal?: (reference: LocalFileReference) => void
  onResolutionChange: (id: string, resolution: ConflictResolution) => void
}) {
  const resourceLabel = item.kind === 'mcp' ? 'MCP' : 'skill'
  return <article className="conflict-card">
    <p className="conflict-card__reason"><strong>CONFLICT REASON:</strong><span>{item.reason}</span></p>
    <ConflictParticipantRow label={`${resourceLabel} A`} onReveal={onReveal} participant={item.reference} />
    <ConflictParticipantRow label={`${resourceLabel} B`} onReveal={onReveal} participant={item.candidate} />
    <div className="conflict-card__actions">
      <input
        aria-label={`New ${item.kind} name`}
        disabled={item.resolution !== 'new'}
        onChange={(event) => onNewNameChange(item.id, event.target.value)}
        value={item.resolution === 'new' ? item.newName : ''}
      />
      {(['new', 'replace', 'remove'] as const).map((resolution) => <Button
        aria-pressed={item.resolution === resolution}
        className={`conflict-card__action${item.resolution === resolution ? ' is-selected' : ''}`}
        key={resolution}
        onClick={() => onResolutionChange(item.id, resolution)}
      >{resolution}</Button>)}
    </div>
  </article>
}

function ConflictParticipantRow({ label, onReveal, participant }: { label: string, onReveal?: (reference: LocalFileReference) => void, participant: ConflictParticipant }) {
  return <div className="conflict-card__participant">
    <strong>{label}:</strong>
    <span title={participant.name}>{participant.name}</span>
    <strong>from:</strong>
    <span title={participant.source}>{participant.source}</span>
    <strong>path:</strong>
    {participant.revealReference && onReveal
      ? <Button className="conflict-card__path" onClick={() => onReveal(participant.revealReference!)} title={participant.path} variant="text"><img alt="" src="/asset/icon/folder-open.svg" /><span>{participant.path}</span></Button>
      : <span title={participant.path}>{participant.path}</span>}
  </div>
}

function groupConflictItems(items: readonly ConflictCheckItem[]): [ConflictCheckItem['kind'], ConflictCheckItem[]][] {
  const groups = new Map<ConflictCheckItem['kind'], ConflictCheckItem[]>()
  for (const item of items) groups.set(item.kind, [...(groups.get(item.kind) ?? []), item])
  return [...groups.entries()]
}
