import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { AgentSettings } from './agent-settings'
import { Switch } from '../../components/switch'
import type { AgentSetting } from '../../../contracts/agent-settings'
import type { GatewayResult } from '../../../application/ports/native-gateway'

const hooks = vi.hoisted(() => ({ states: [] as unknown[], refs: [] as { current: unknown }[], cursor: 0, refCursor: 0, effects: [] as Array<() => (() => void)> }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.states)) hooks.states[index] = initial
    return [hooks.states[index], (value: unknown) => { hooks.states[index] = value }]
  },
  useRef: (value: unknown) => { const index = hooks.refCursor++; return hooks.refs[index] ??= { current: value } },
  useEffect: (effect: () => (() => void)) => { hooks.effects.push(effect) },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../../components/operation-error-modal', () => ({ OperationErrorModal: () => null }))

const settings: AgentSetting[] = [{ id: 'autoDangerousMode', labelKey: 'mode', hintKey: 'modeHint', control: 'toggle', value: false }]
function findSwitch(node: ReactNode): ReactElement<{ checked: boolean; disabled: boolean; onCheckedChange: (value: boolean) => void }> | undefined {
  if (Array.isArray(node)) return node.map(findSwitch).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return
  const element = node as ReactElement<{ children?: ReactNode }>
  return element.type === Switch ? element as ReturnType<typeof findSwitch> : findSwitch(element.props.children)
}
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
beforeEach(() => {
  hooks.states = []; hooks.refs = []; hooks.effects = []; hooks.cursor = 0; hooks.refCursor = 0
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
})
afterEach(() => vi.unstubAllGlobals())

it('保存成功前保持原开关状态并禁止重复提交', async () => {
  let finish!: (value: GatewayResult<AgentSetting[]>) => void
  const services = { load: vi.fn(async () => ({ ok: true as const, value: settings })), save: vi.fn(() => new Promise<GatewayResult<AgentSetting[]>>(resolve => { finish = resolve })) }
  const render = () => { hooks.cursor = 0; hooks.refCursor = 0; hooks.effects = []; return AgentSettings({ services }) }
  render(); const close = hooks.effects[0](); await flush()
  findSwitch(render())!.props.onCheckedChange(true)
  expect(findSwitch(render())!.props).toMatchObject({ checked: false, disabled: true })
  findSwitch(render())!.props.onCheckedChange(true)
  expect(services.save).toHaveBeenCalledTimes(1)
  finish({ ok: true, value: [{ ...settings[0], value: true }] }); await flush()
  expect(findSwitch(render())!.props.checked).toBe(true)
  expect(findSwitch(render())!.props.disabled).toBeFalsy()
  close()
})
it('保存失败不切换状态，卸载后旧结果不更新状态', async () => {
  const failure = { ok: false as const, error: { code: 'preconditionFailed' as const, params: {} } }
  let finish!: (value: GatewayResult<AgentSetting[]>) => void
  const services = { load: async () => ({ ok: true as const, value: settings }), save: vi.fn(async (): Promise<GatewayResult<AgentSetting[]>> => failure) }
  const render = () => { hooks.cursor = 0; hooks.refCursor = 0; hooks.effects = []; return AgentSettings({ services }) }
  render(); const close = hooks.effects[0](); await flush()
  findSwitch(render())!.props.onCheckedChange(true); await flush()
  expect(findSwitch(render())!.props.checked).toBe(false)
  expect(hooks.states[3]).toEqual(failure.error)
  services.save.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  findSwitch(render())!.props.onCheckedChange(true)
  close()
  const before = [...hooks.states]
  finish({ ok: true, value: [{ ...settings[0], value: true }] }); await flush()
  expect(hooks.states).toEqual(before)
})
