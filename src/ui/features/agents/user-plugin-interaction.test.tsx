import { MissingPluginDialog } from './missing-plugin-dialog'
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
const mountEffects = () => {
  const cleanups = hooks.effects.map(effect => effect())
  return () => cleanups.forEach(cleanup => cleanup?.())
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
  render(); const cleanup = mountEffects()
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
  render(); const cleanup = mountEffects()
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

function dialog(node: ReactNode): ReactElement<Parameters<typeof MissingPluginDialog>[0]> | undefined {
  if (Array.isArray(node)) return node.map(dialog).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const element = node as ReactElement<{ children?: ReactNode }>
  return element.type === MissingPluginDialog ? element as ReturnType<typeof dialog> : dialog(element.props.children)
}
it.each(['later', 'never'] as const)('弹窗 %s 仅提交提示偏好，不触发配置写入', async choice => {
  const candidate = { identifier: 'new@market', name: 'new' }
  const services: UserPluginServices = {
    loadUserPlugins: vi.fn(async () => ({ ok: true as const, value: { ...data, promptPlugins: [candidate] } })),
    setUserPluginEnabled: vi.fn(), addMissingUserPlugins: vi.fn(),
    dismissMissingUserPlugins: vi.fn(async () => ({ ok: true as const, value: undefined })),
  }
  const render = () => { hooks.cursor = 0; hooks.effects = []; return UserPluginOverview({ services }) }
  render(); const cleanup = mountEffects()
  await settle()
  const before = render()
  expect(dialog(before)!.props.plugins).toEqual([candidate])
  expect(rows(before)!.props.blocked).toBe(true)
  dialog(before)!.props.onChoose(choice)
  await settle()
  expect(dialog(render())).toBeUndefined()
  expect(services.dismissMissingUserPlugins).toHaveBeenCalledWith(['new@market'], choice === 'never')
  expect(services.addMissingUserPlugins).not.toHaveBeenCalled()
  cleanup?.()
})
it('Add 期间阻止重复提交；切换页面后不接收旧请求结果', async () => {
  let finish!: (result: GatewayResult<Overview>) => void
  const candidate = { identifier: 'new@market', name: 'new' }
  const services: UserPluginServices = {
    loadUserPlugins: vi.fn(async () => ({ ok: true as const, value: { ...data, promptPlugins: [candidate] } })),
    setUserPluginEnabled: vi.fn(),
    addMissingUserPlugins: vi.fn(() => new Promise<GatewayResult<Overview>>(resolve => { finish = resolve })),
  }
  const render = () => { hooks.cursor = 0; hooks.effects = []; return UserPluginOverview({ services }) }
  render(); const cleanup = mountEffects()
  await settle()
  const prompt = dialog(render())!
  prompt.props.onChoose('add'); prompt.props.onChoose('add')
  expect(dialog(render())!.props.busy).toBe(true)
  expect(services.addMissingUserPlugins).toHaveBeenCalledTimes(1)
  expect(rows(render())!.props.data.plugins).toBe(data.plugins)
  cleanup?.()
  finish({ ok: true, value: { ...data, plugins: [] } })
  await settle()
  expect(rows(render())!.props.data.plugins).toBe(data.plugins)
})
it('Add 成功后关闭弹窗并原位回显', async () => {
  const candidate = { identifier: 'new@market', name: 'new' }
  const next = { ...data, plugins: [...data.plugins, { ...data.plugins[0], identifier: candidate.identifier, name: candidate.name }] }
  const services: UserPluginServices = {
    loadUserPlugins: vi.fn(async () => ({ ok: true as const, value: { ...data, promptPlugins: [candidate] } })),
    setUserPluginEnabled: vi.fn(), addMissingUserPlugins: vi.fn(async () => ({ ok: true as const, value: next })),
  }
  const render = () => { hooks.cursor = 0; hooks.effects = []; return UserPluginOverview({ services }) }
  render(); const cleanup = mountEffects()
  await settle()
  dialog(render())!.props.onChoose('add')
  await settle()
  expect(dialog(render())).toBeUndefined()
  expect(rows(render())!.props.data).toBe(next)
  expect(rows(render())!.props.blocked).toBe(false)
  cleanup?.()
})

it('只读插件保留开关状态且禁用 Switch', () => {
  for (const enabled of [false, true]) {
    const plugin = { ...data.plugins[0], readOnly: true, enabled, validation: { ...data.plugins[0].validation, configuration: { ...data.plugins[0].validation.configuration, status: enabled ? 'enabled' as const : 'disabled' as const } } }
    const tree = UserPluginRows({ data: { ...data, plugins: [plugin] }, busy: false, onToggle: vi.fn() })
    const row = tree.props.children[0].props.children(null, enabled)
    expect(row.props.className).toContain('is-read-only')
    const control = row.props.children[1]
    expect(control.props.disabled).toBe(true)
    expect(control.props.checked).toBe(enabled)
  }
})

it('其他插件切换时只读开关不应用等待样式', () => {
  const plugin = { ...data.plugins[0], readOnly: true }
  for (const busy of [false, true]) {
    const tree = UserPluginRows({ data: { ...data, plugins: [plugin] }, busy, pending: 'other@market', onToggle: vi.fn() })
    const control = tree.props.children[0].props.children(null, plugin.enabled === true).props.children[1]
    expect(control.props.disabled).toBe(true)
    expect(control.props.className).toBeUndefined()
    expect(control.props.checked).toBe(false)
  }
})
