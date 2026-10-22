import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TagPicker } from './tag-picker'
import { Tag } from './tag'
import { Button } from './button'

const state: unknown[] = []
let cursor = 0
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useEffect: () => undefined,
  useRef: () => ({ current: null }),
  useState: (initial: unknown) => {
    const index = cursor++
    if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial
    return [state[index], (next: unknown) => { state[index] = typeof next === 'function' ? next(state[index]) : next }]
  },
}))
vi.mock('react-i18next', async () => {
  const { createInstance } = await import('i18next')
  const { enUs } = await import('../i18n/en-us')
  const i18n = createInstance()
  await i18n.init({ lng: 'en-US', resources: { 'en-US': { translation: enUs } }, interpolation: { escapeValue: false } })
  return { useTranslation: () => ({ t: i18n.t.bind(i18n), i18n }) }
})
vi.mock('react-dom', () => ({ createPortal: (node: unknown) => node }))

type Node = { type: unknown; props: Record<string, any> }
function find(node: any, match: (node: Node) => boolean): Node | undefined {
  if (!node || typeof node !== 'object') return undefined
  if (match(node)) return node
  return [node.props?.children].flat(Infinity).map(child => find(child, match)).find(Boolean)
}
afterEach(() => vi.unstubAllGlobals())
beforeEach(() => { state.length = 0; cursor = 0; vi.stubGlobal('document', { body: {} }) })

it('新增与多选保持草稿，Apply 才提交去重后的标签', () => {
  const onApply = vi.fn(); const onClose = vi.fn()
  const render = () => { cursor = 0; return TagPicker({ availableTags: ['doc', 'doc', 'coding'], selectedTags: ['doc'], onApply, onClose }) }
  let tree = render()
  find(tree, n => n.type === 'input')!.props.onChange({ target: { value: ' automation ' } })
  tree = render()
  expect(find(tree, n => n.type === Tag && n.props.label === 'doc')).toBeDefined()
  expect(find(tree, n => n.type === Tag && n.props.label === 'coding')).toBeDefined()
  find(tree, n => n.type === 'form')!.props.onSubmit({ preventDefault() {} })
  expect(onApply).not.toHaveBeenCalled()
  tree = render()
  expect(find(tree, n => n.type === Tag && n.props.label === 'automation')!.props.selected).toBe(true)
  find(tree, n => n.type === Tag && n.props.label === 'doc')!.props.onClick()
  tree = render()
  find(tree, n => n.type === Button)!.props.onClick()
  expect(onApply).toHaveBeenCalledWith(['automation'])
  expect(onClose).toHaveBeenCalledOnce()
})

it('Escape 关闭时不提交草稿', () => {
  const onApply = vi.fn(); const onClose = vi.fn()
  const tree = TagPicker({ availableTags: [], selectedTags: [], onApply, onClose })
  find(tree, n => n.type === 'dialog')!.props.onCancel({ preventDefault() {} })
  expect(onClose).toHaveBeenCalledOnce()
  expect(onApply).not.toHaveBeenCalled()
})

it('预设排在已有标签之前并去重，未选择不提交，选择后可应用', () => {
  const onApply = vi.fn()
  const render = () => { cursor = 0; return TagPicker({ availableTags: ['doc', 'coding'], selectedTags: [], onApply, onClose: vi.fn() }) }
  let tree = render()
  const list = find(tree, n => n.props?.['aria-label'] === 'Available tags')!
  const tags = list.props.children[0] as Node[]
  expect(tags.map(tag => tag.props.label)).toEqual(['coding', 'design', 'research', 'doc'])
  expect(tags.every(tag => !tag.props.selected)).toBe(true)
  find(tree, n => n.type === Button)!.props.onClick()
  expect(onApply).toHaveBeenLastCalledWith([])
  find(tree, n => n.type === Tag && n.props.label === 'research')!.props.onClick()
  tree = render()
  find(tree, n => n.type === Button)!.props.onClick()
  expect(onApply).toHaveBeenLastCalledWith(['research'])
})
