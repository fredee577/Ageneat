import { expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { NewProjectPage } from './new-project-page'
import { ProjectWriteControls } from './project-write-controls'
import { Switch } from '../../components/switch'
import type { ConfigurationLibraryServices } from '../../../application/project-library'
import type { UserPluginOverview } from '../../../application/user-plugin'
const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, effects: [] as Array<() => void | (() => void)> }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial
    return [hooks.values[index], (value: unknown) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value }]
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = { current: initial }
    return hooks.values[index]
  },
  useMemo: (fn: () => unknown) => fn(),
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void | (() => void)) => { hooks.effects.push(effect) },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../../components/operation-error-modal', () => ({ OperationErrorModal: () => null }))
vi.mock('../../components/status-toast', () => ({ StatusToast: () => null, useStatusToast: () => ({ notification: null, showToast: vi.fn(), dismissToast: vi.fn() }) }))

function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) return node.map(child => find(child, type)).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const element = node as ReactElement<Record<string, unknown>>
  return element.type === type ? element : find(element.props.children as ReactNode, type)
}
it('用户 Edit 开关只生成批量草稿，取消不写入且不修改原始状态', async () => {
  const data: UserPluginOverview = { incomplete: false, issues: [], plugins: [{ identifier: 'demo@market', name: 'demo', enabled: false, hash: 'before', filePath: '.codex/config.toml', validation: { identifier: 'demo@market', scope: 'user', passed: true, installationCheck: { passed: true }, configuration: { status: 'disabled', path: '/home/.codex/config.toml' } } }] }
  const applyProject = vi.fn()
  const services = { loadUserPlugins: vi.fn(async () => ({ ok: true, value: data })), instructionTarget: () => '.codex/AGENTS.md', applyProject } as unknown as ConfigurationLibraryServices
  const onCancel = vi.fn()
  const render = () => { hooks.cursor = 0; hooks.effects = []; return NewProjectPage({ pinSettings: { load: vi.fn(), set: vi.fn() }, scope: 'user', initialProject: { agentId: 'codex', path: '/home' }, services, initialSessions: { start: vi.fn() }, onChooseProjectFolder: vi.fn(), onCancel, onSaved: vi.fn() }) }
  render(); hooks.effects[1]()
  await Promise.resolve(); await Promise.resolve()
  const initial = render()
  expect(find(initial, Switch)!.props.checked).toBe(false)
  expect(find(initial, ProjectWriteControls)!.props.pluginState).toBeUndefined()
  ;(find(initial, Switch)!.props.onCheckedChange as (value: boolean) => void)(true)
  const edited = render()
  expect(find(edited, Switch)!.props.checked).toBe(true)
  expect(find(edited, ProjectWriteControls)!.props.pluginState).toEqual({ path: '.codex/config.toml', expectedHash: 'before', changes: [{ identifier: 'demo@market', enabled: true }] })
  expect(data.plugins[0].enabled).toBe(false)
  const cancel = (node: ReactNode): ReactElement<Record<string, unknown>> | undefined => {
    if (Array.isArray(node)) return node.map(cancel).find(Boolean)
    if (!node || typeof node !== 'object' || !('props' in node)) return undefined
    const element = node as ReactElement<Record<string, unknown>>
    return element.props.onClick === onCancel ? element : cancel(element.props.children as ReactNode)
  }
  ;(cancel(edited)!.props.onClick as () => void)()
  expect(onCancel).toHaveBeenCalledOnce()
  expect(applyProject).not.toHaveBeenCalled()
})
