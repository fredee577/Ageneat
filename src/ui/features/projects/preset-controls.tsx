import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LibraryResource } from '../../../contracts/library'

const actionIcons = {
  apply: new URL('../../../../asset/check.svg', import.meta.url).href,
  update: new URL('../../../../asset/save.svg', import.meta.url).href,
  save: new URL('../../../../asset/sticky-note-plus.svg', import.meta.url).href,
}

function ActionIcon({ src }: { src: string }) {
  return <span className="preset-icon-button__icon" aria-hidden="true" style={{ maskImage: `url(${JSON.stringify(src)})`, WebkitMaskImage: `url(${JSON.stringify(src)})` }} />
}

export function PresetControls({ presets, selectedId, agentIcons, modified, busy, canApply, canUpdate, canSave, onSelect, onApply, onUpdate, onSave }: {
  presets: LibraryResource[]; selectedId: string; agentIcons: Record<string, string>; modified: boolean; busy: boolean;
  canApply: boolean; canUpdate: boolean; canSave: boolean;
  onSelect: (id: string) => void; onApply: () => void; onUpdate: () => void; onSave: () => void;
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const listId = useId()
  const selected = presets.find((resource) => resource.id === selectedId)
  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent | FocusEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    // 按钮点击在 WebView 中可能先触发空 relatedTarget 的 blur；仅真实移到外部时关闭。 / WebView clicks may blur without relatedTarget; close only on an actual outside target.
    document.addEventListener('pointerdown', close)
    document.addEventListener('focusin', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('focusin', close)
    }
  }, [open])
  const focusOption = (index: number) => {
    const options = root.current?.querySelectorAll<HTMLButtonElement>('[role="option"]')
    if (options?.length) options[(index + options.length) % options.length].focus()
  }
  useEffect(() => { if (open) focusOption(Math.max(0, presets.findIndex((preset) => preset.id === selectedId))) }, [open])
  return <div className="project-preset" ref={root}>
    <span id={`${listId}-label`}>{t('newProject.preset')}</span>
    <div className="preset-picker">
      <button type="button" ref={trigger} className="preset-picker__trigger" disabled={busy || !presets.length}
        aria-labelledby={`${listId}-label ${listId}-value`} aria-expanded={open} aria-haspopup="listbox" aria-controls={open ? listId : undefined}
        onClick={() => setOpen((current) => !current)} onKeyDown={(event) => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true) } }}>
        {selected?.preset && <img alt="" src={agentIcons[selected.preset.agentId]} />}
        <span id={`${listId}-value`} className="preset-picker__value">
          {modified && <span className="preset-modified">({t('preset.modified')})</span>}
          <span className="preset-picker__name" title={selected?.name}>{selected?.name ?? t('preset.choose')}</span>
        </span><span aria-hidden="true">⌄</span>
      </button>
      {open && <div id={listId} role="listbox" aria-label={t('preset.choose')} className="preset-picker__options">
        {presets.map((preset, index) => <button type="button" role="option" key={preset.id} aria-selected={selectedId === preset.id}
          onClick={() => { onSelect(preset.id); setOpen(false); trigger.current?.focus() }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') { event.preventDefault(); setOpen(false); trigger.current?.focus() }
            if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
              event.preventDefault(); focusOption(event.key === 'Home' ? 0 : event.key === 'End' ? presets.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1))
            }
          }}>
          {preset.preset && <img alt="" src={agentIcons[preset.preset.agentId]} />}<span>{preset.name}</span>
        </button>)}
      </div>}
    </div>
    <button className="preset-icon-button" type="button" disabled={!canApply || busy} title={t('preset.apply')} aria-label={t('preset.apply')} onClick={onApply}><ActionIcon src={actionIcons.apply} /></button>
    <button className="preset-icon-button" type="button" disabled={!canUpdate || busy} title={t('preset.update')} aria-label={t('preset.update')} onClick={onUpdate}>
      <ActionIcon src={actionIcons.update} />
    </button>
    <button className="preset-icon-button" type="button" disabled={!canSave || busy} title={t(canSave ? 'preset.saveNew' : 'preset.requireSelection')} aria-label={t('preset.saveNew')} onClick={onSave}><ActionIcon src={actionIcons.save} /></button>
  </div>
}
