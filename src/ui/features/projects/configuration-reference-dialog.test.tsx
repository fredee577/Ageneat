import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { ConfigurationReferenceDialog } from './configuration-reference-dialog'
import { Button } from '../../components/button'
const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const i = hooks.cursor++; if (!(i in hooks.values)) hooks.values[i] = initial; return [hooks.values[i], (value: unknown) => { hooks.values[i] = typeof value === 'function' ? value(hooks.values[i]) : value }] },
  useRef: (initial: unknown) => { const i = hooks.cursor++; if (!(i in hooks.values)) hooks.values[i] = { current: initial }; return hooks.values[i] },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
function buttons(node: ReactNode): ReactElement<{ children: string; onClick: () => Promise<void> | void }>[] {
  if (Array.isArray(node)) return node.flatMap(buttons)
  if (!node || typeof node !== 'object' || !('props' in node)) return []
  const el = node as ReactElement<{ children: ReactNode }>
  return el.type === Button ? [el as never] : buttons(el.props.children)
}
beforeEach(() => { hooks.values = []; hooks.cursor = 0 })
it('只读仅提供 Remove，缺失提供 Ignore；忽略不写入', () => {
  const remove = vi.fn(), onDismiss = vi.fn()
  const view = ConfigurationReferenceDialog({ items: [{ resourceId: 'mcp/a', name: 'A', kind: 'mcp', reason: 'readOnly' }, { resourceId: 'skill/b', name: 'B', kind: 'skill', reason: 'missing' }], remove, onDismiss })
  const actions = buttons(view)
  expect(actions.map(action => action.props.children)).toEqual(['newProject.referenceErrors.remove', 'newProject.referenceErrors.ignore', 'newProject.referenceErrors.remove'])
  actions[1].props.onClick()
  expect(remove).not.toHaveBeenCalled()
  expect(onDismiss).not.toHaveBeenCalled()
})
it('移除仅传递当前资源 ID，失败保留弹窗', async () => {
  const remove = vi.fn(async () => ({ ok: false as const, error: { code: 'operationFailed' as const, params: {} } })), onDismiss = vi.fn()
  const props = { items: [{ resourceId: 'mcp/a', name: 'A', kind: 'mcp', reason: 'readOnly' as const }], remove, onDismiss }
  buttons(ConfigurationReferenceDialog(props))[0].props.onClick()
  await Promise.resolve(); await Promise.resolve()
  expect(remove).toHaveBeenCalledWith(['mcp/a'])
  expect(onDismiss).not.toHaveBeenCalled()
  hooks.cursor = 0
  expect(JSON.stringify(ConfigurationReferenceDialog(props))).toContain('newProject.referenceErrors.removeFailed')
})
