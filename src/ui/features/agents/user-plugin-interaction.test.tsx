import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import type { UserPluginOverview as Overview, UserPluginServices, UserPluginUpdate } from '../../../application/user-plugin'
import type { GatewayResult } from '../../../application/ports/native-gateway'
import { UserPluginOverview, UserPluginRows } from './user-plugin-overview'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, effects: [] as Array<() => void | (() => void)> }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = initial
    return [hooks.values[index], (value: unknown) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value }]
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = { current: initial }
    return hooks.values[index]
  },
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void | (() => void)) => { hooks.effects.push(effect) },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../../components/operation-error-modal', () => ({ OperationErrorModal: () => null }))
vi.mock('../../components/status-toast', () => ({ StatusToast: () => null, useStatusToast: () => ({ notification: null, showToast: vi.fn(), dismissToast: vi.fn() }) }))
const data: Overview = { incomplete: false, issues: [], plugins: [{ identifier: 'demo@market', name: 'demo', enabled: false, hash: 'before', filePath: '.codex/config.toml', validation: { identifier: 'demo@market', scope: 'user', passed: true, installationCheck: { passed: true }, configuration: { status: 'disabled', path: '/home/.codex/config.toml' } } }] }
function rows(node: ReactNode): ReactElement<Parameters<typeof UserPluginRows>[0]> | undefined {
  if (Array.isArray(node)) return node.map(rows).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const element = node as ReactElement<{ children?: ReactNode }>
  return element.type === UserPluginRows ? element as ReturnType<typeof rows> : rows(element.props.children)
}
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }
beforeEach(() => {
  hooks.values = []; hooks.cursor = 0; hooks.effects = []
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
})
afterEach(() => vi.unstubAllGlobals())

it('切换过程中保留列表、阻止重复写入，成功后原位更新且不再完整扫描', async () => {
  let finish!: (value: GatewayResult<UserPluginUpdate>) => void
  const services: UserPluginServices = {
    loadUserPlugins: vi.fn(async () => ({ ok: true as const, value: data })),
    setUserPluginEnabled: vi.fn(() => new Promise<GatewayResult<UserPluginUpdate>>(resolve => { finish = resolve })),
  }
  const render = () => { hooks.cursor = 0; hooks.effects = []; return UserPluginOverview({ services }) }
  render(); const cleanup = hooks.effects[0]()
  await settle()
  const initial = rows(render())!
  initial.props.onToggle(data.plugins[0], true)
  initial.props.onToggle(data.plugins[0], true)
  const saving = rows(render())!
  expect(saving.props.data).toBe(data)
  expect(saving.props.busy).toBe(true)
  expect(saving.props.pending).toBe('demo@market')
  expect(services.setUserPluginEnabled).toHaveBeenCalledTimes(1)
  finish({ ok: true, value: { identifier: 'demo@market', enabled: true, hash: 'after' } })
  await settle()
  const saved = rows(render())!
  expect(saved.props.busy).toBe(false)
  expect(saved.props.data.plugins[0]).toMatchObject({ enabled: true, hash: 'after' })
  expect(services.loadUserPlugins).toHaveBeenCalledTimes(1)
  cleanup?.()
})
it('切换失败保留列表但暂停操作，窗口聚焦完整刷新后恢复', async () => {
  const services: UserPluginServices = {
    loadUserPlugins: vi.fn(async () => ({ ok: true as const, value: data })),
    setUserPluginEnabled: vi.fn(async () => ({ ok: false as const, error: { code: 'operationFailed' as const, params: {} } })),
  }
  const render = () => { hooks.cursor = 0; hooks.effects = []; return UserPluginOverview({ services }) }
  render(); const cleanup = hooks.effects[0]()
  await settle()
  rows(render())!.props.onToggle(data.plugins[0], true)
  await settle()
  const failed = rows(render())!
  expect(failed.props.data).toBe(data)
  expect(failed.props.blocked).toBe(true)
  const focus = vi.mocked(window.addEventListener).mock.calls.find(call => call[0] === 'focus')![1] as () => void
  focus()
  expect(rows(render())!.props.data).toBe(data)
  await settle()
  expect(rows(render())!.props.blocked).toBe(false)
  expect(services.loadUserPlugins).toHaveBeenCalledTimes(2)
  cleanup?.()
})
