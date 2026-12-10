import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { PluginPackage, PluginPackageList, PluginChildrenContext } from './plugin-package'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, contexts: new Map<unknown, unknown>(), toast: vi.fn() }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useContext: (context: unknown) => hooks.contexts.get(context) ?? { agentId: 'pi', scope: 'user' },
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = initial
    return [hooks.values[index], (next: unknown) => { hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next }]
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = { current: initial }
    return hooks.values[index]
  },
  useEffect: () => {},
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('./status-toast', () => ({ StatusToast: () => null, useStatusToast: () => ({ notification: null, showToast: hooks.toast, dismissToast: vi.fn() }) }))
const child = { field: 'skills', path: 'skills/a/SKILL.md', name: 'A', enabled: true }
const plugin = { resourceType: 'package' as const, identifier: 'npm:demo', name: 'Demo', enabled: false, filePath: '.pi/agent/settings.json', hash: 'new' }
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!node || typeof node !== 'object' || !('props' in node)) return []
  const element = node as ReactElement<Record<string, unknown>>
  return [element, ...elements(element.props.children as ReactNode)]
}
beforeEach(() => {
  hooks.cursor = 0
  hooks.values = [true, { children: [child], incomplete: false, enabled: true, editable: true }, false, null]
  hooks.contexts.clear()
  hooks.toast.mockClear()
})
it('刷新时保留子行且禁止重复操作，不替换为加载文字', () => {
  hooks.values[2] = true
  hooks.contexts.set(PluginChildrenContext, {})
  const render = vi.fn((_expand: ReactNode, _enabled: boolean) => null)
  const tree = PluginPackage({ plugin, busy: false, children: render })
  const switches = elements(tree).filter(element => element.type === 'input' && element.props.type === 'checkbox')
  expect(switches).toHaveLength(1)
  expect(switches[0].props.checked).toBe(true)
  expect(switches[0].props.disabled).toBe(true)
  expect(render.mock.calls[0]).toEqual([expect.anything(), true, expect.any(Function), true])
})
it('包总开关走统一写入并等待刷新完成后解锁', async () => {
  const order: string[] = []
  const setEnabled = vi.fn(async () => { order.push('write'); return { ok: true, value: { children: [child], incomplete: false, enabled: true, editable: true } } })
  hooks.contexts.set(PluginChildrenContext, { setEnabled })
  let toggle: ((enabled: boolean) => void) | undefined
  PluginPackage({ plugin, busy: false, onBusyChange: value => order.push(value ? 'lock' : 'unlock'), onChange: async () => { order.push('refresh') }, children: (_expand, _enabled, action) => { toggle = action; return null } })
  toggle!(false)
  for (let i = 0; i < 8; i++) await Promise.resolve()
  expect(setEnabled).toHaveBeenCalledWith({ agentId: 'pi' }, plugin, false)
  expect(order).toEqual(['lock', 'write', 'refresh', 'unlock'])
  expect(hooks.toast).toHaveBeenCalledTimes(1)
})


it('同组只展开一项，再次点击同一项收起', () => {
  hooks.values = []; hooks.cursor = 0
  const render = () => {
    hooks.cursor = 0
    return PluginPackageList({ children: null }).props.value
  }
  let value = render()
  value.toggle('A')
  value = render()
  expect(value.active).toBe('A')
  value.toggle('B')
  value = render()
  expect(value.active).toBe('B')
  value.toggle('B')
  expect(render().active).toBeNull()
})

it('空白和类型可展开，名称 hovercard 与总开关不触发展开', () => {
  hooks.values[0] = false
  hooks.contexts.set(PluginChildrenContext, {})
  const tree = PluginPackage({ plugin, busy: false, children: () => null })
  const header = elements(tree).find(element => String(element.props.className).includes('plugin-package__header'))!
  const click = header.props.onClick as (event: unknown) => void
  click({ target: { closest: () => ({}) } })
  expect(hooks.values[0]).toBe(false)
  click({ target: { closest: () => null } })
  expect(hooks.values[0]).toBe(true)
})

it('子项复用勾选框，显示类型和名称', () => {
  hooks.contexts.set(PluginChildrenContext, {})
  const tree = PluginPackage({ plugin, busy: false, children: () => null })
  const all = elements(tree)
  expect(all.some(element => element.props.children === 'Skill')).toBe(true)
  expect(all.some(element => element.props.children === 'A')).toBe(true)
  expect(all.filter(element => element.props.type === 'checkbox')).toHaveLength(1)
  expect(all.some(element => element.props.role === 'switch')).toBe(false)
})

it('关闭包灰显子项且无法直接勾选，开启后恢复操作', async () => {
  const toggle = vi.fn()
  hooks.contexts.set(PluginChildrenContext, { toggle })
  hooks.values[1] = { children: [{ ...child, enabled: false }], incomplete: false, enabled: false, editable: false }
  let tree = PluginPackage({ plugin, busy: false, children: () => null })
  let checkbox = elements(tree).find(element => element.props.type === 'checkbox')!
  expect(checkbox.props.disabled).toBe(true)
  expect(elements(tree).some(element => element.props.className === 'plugin-package__child is-disabled')).toBe(true)
  ;(checkbox.props.onChange as (event: unknown) => void)({ target: { checked: true } })
  await Promise.resolve()
  expect(toggle).not.toHaveBeenCalled()
  hooks.cursor = 0
  hooks.values[1] = { children: [child], incomplete: false, enabled: true, editable: true }
  tree = PluginPackage({ plugin, busy: false, children: () => null })
  checkbox = elements(tree).find(element => element.props.type === 'checkbox')!
  expect(checkbox.props.disabled).toBe(false)
})

it('关闭时保存的勾选保持选中且不可操作，总开关仍关闭', () => {
  hooks.contexts.set(PluginChildrenContext, {})
  hooks.values[1] = { children: [{ ...child, enabled: false, selected: true }], incomplete: false, enabled: false, editable: false }
  const render = vi.fn((_expand: ReactNode, _enabled: boolean) => null)
  const tree = PluginPackage({ plugin, busy: false, children: render })
  const checkbox = elements(tree).find(element => element.props.type === 'checkbox')!
  expect(checkbox.props.checked).toBe(true)
  expect(checkbox.props.disabled).toBe(true)
  expect(render.mock.calls[0][1]).toBe(false)
})


it('刷新失败不显示成功 Toast', async () => {
  hooks.contexts.set(PluginChildrenContext, { setEnabled: async () => ({ ok: true, value: { children: [child], incomplete: false, enabled: true, editable: true } }) })
  let toggle: ((enabled: boolean) => void) | undefined
  PluginPackage({ plugin, busy: false, onChange: async () => { throw new Error('refresh failed') }, children: (_expand, _enabled, action) => { toggle = action; return null } })
  toggle!(false)
  for (let i = 0; i < 8; i++) await Promise.resolve()
  expect(hooks.toast).not.toHaveBeenCalled()
})
