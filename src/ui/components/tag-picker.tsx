import { textInputBehavior } from './form-controls'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Button } from './button'
import { Tag } from './tag'

// 仅补充候选，不默认选中或写入资源。 / Suggestions only; never preselect or persist automatically.
const presetTags = ['coding', 'design', 'research'] as const

export interface TagPickerProps {
  availableTags: readonly string[]
  selectedTags: readonly string[]
  onApply: (tags: string[]) => void
  onClose: () => void
}

export function normalizeTags(tags: readonly string[]): string[] {
  return [...new Set(tags.map(tag => tag.trim()).filter(Boolean))]
}

// 每次打开重新建立草稿；关闭不提交，文件保存交给调用方。 / Mount a fresh draft on open; closing discards it and callers own persistence.
export function TagPicker({ availableTags, selectedTags, onApply, onClose }: TagPickerProps) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [newTag, setNewTag] = useState('')
  const [created, setCreated] = useState<string[]>([])
  const [selected, setSelected] = useState(() => normalizeTags(selectedTags))
  useEffect(() => {
    const element = dialog.current!
    const previousFocus = document.activeElement as HTMLElement | null
    element.showModal()
    element.focus()
    return () => { element.close(); previousFocus?.focus() }
  }, [])
  const tags = normalizeTags([...presetTags, ...availableTags, ...selectedTags, ...created])
  const name = newTag.trim()
  const canCreate = Boolean(name) && !tags.includes(name)
  const add = () => {
    if (!canCreate) return
    setCreated(current => [...current, name])
    setSelected(current => [...current, name])
    setNewTag('')
    input.current?.focus()
  }
  return createPortal(<dialog ref={dialog} tabIndex={-1} autoFocus className="tag-picker" aria-label={t('tagPicker.chooseTags')} onCancel={event => { event.preventDefault(); onClose() }} onClick={event => {
    if (event.target !== event.currentTarget) return
    const bounds = event.currentTarget.getBoundingClientRect()
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose()
  }}>
    <div className="tag-picker__content">
      <form className="tag-picker__create" onSubmit={event => { event.preventDefault(); add() }}>
        <input {...textInputBehavior} ref={input} className="form-control form-input" aria-label={t('tagPicker.newTagName')} value={newTag} onChange={event => setNewTag(event.target.value)} />
        <button className="tag-picker__add" type="submit" aria-label={t('tagPicker.createTag')} disabled={!canCreate}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg></button>
      </form>
      <div className="tag-picker__tags" aria-label={t('tagPicker.availableTags')}>
        {tags.map(tag => <Tag key={tag} label={tag} selected={selected.includes(tag)} onClick={() => setSelected(current => current.includes(tag) ? current.filter(value => value !== tag) : [...current, tag])} />)}
        {!tags.length && <p className="tag-picker__empty">{t('tagPicker.empty')}</p>}
      </div>
      <footer className="tag-picker__footer"><Button onClick={() => { onApply(selected); onClose() }}>{t('tagPicker.apply')}</Button></footer>
    </div>
  </dialog>, document.body)
}
