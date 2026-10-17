import type { DiscoveredAgent } from '../application/find-installed-agents'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const hooks = vi.hoisted(() => ({
  instructionState: 'inactive' as 'inactive' | 'active' | 'done',
  updates: vi.fn(),
  effects: [] as Array<() => void | (() => void)>,
  discover: vi.fn(async () => ({ kind: 'discovery', result: { ok: true, value: [] as DiscoveredAgent[] } })),
}))

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useState: (initial: unknown) => [
    initial === 'checking' ? 'initialization'
      : initial === 'inactive' ? hooks.instructionState
      : typeof initial === 'function' ? initial() : initial,
    hooks.updates,
  ],
  useCallback: <T extends (...args: never[]) => unknown>(callback: T) => callback,
  useMemo: (create: () => unknown) => create(),
  useRef: (current: unknown) => ({ current }),
  useEffect: (effect: () => void | (() => void)) => { hooks.effects.push(effect) },
}))
vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({ i18n: { language: 'en-US' }, t: (key: string) => key }),
}))
vi.mock('../application/initialization-workflow', async (importOriginal) => ({
  ...await importOriginal<typeof import('../application/initialization-workflow')>(),
  discoverInitializationAgents: hooks.discover,
}))

let AppShell: typeof import('./app-shell').AppShell

beforeAll(async () => {
  vi.stubGlobal('window', {
    addEventListener: () => {},
    innerHeight: 900,
    innerWidth: 1440,
    location: { protocol: 'http:', hostname: 'localhost', port: '1420' },
    removeEventListener: () => {},
    setTimeout: () => 0,
  })
  ;({ AppShell } = await import('./app-shell'))
})

afterEach(() => {
  hooks.effects = []
  hooks.discover.mockClear()
})

describe('初始化发现 Effect 的阶段边界', () => {
  it.each(['inactive', 'active', 'done'] as const)('%s 阶段仅在尚未进入新指令步骤时发现 Agent', (state) => {
    hooks.instructionState = state
    AppShell()
    // 只运行发现 Effect，隔离窗口监听与启动恢复。 / Run only discovery, isolated from window listeners and startup recovery.
    const cleanup = hooks.effects.at(-1)!()
    expect(hooks.discover).toHaveBeenCalledTimes(state === 'inactive' ? 1 : 0)
    cleanup?.()
  })
})


it('Finding 至少 2.5 秒，随后每项间隔 450ms 展示，最后反馈启动异常', async () => {
  const pending: Array<{ callback: () => void; delay: number }> = []
  window.setTimeout = vi.fn((callback: () => void, delay: number) => {
    pending.push({ callback, delay })
    return 0
  }) as unknown as typeof window.setTimeout
  const agent: DiscoveredAgent = { agentId: 'claude', supported: true, configRoot: null, targetRoot: '~/.claude', editions: { cli: { installed: true, version: null, manualAdjust: false, launch: { command: 'claude', status: 'commandNotFound', commandPath: null, checkedAt: '2026-10-03T00:00:00Z' } } } }
  hooks.discover.mockResolvedValueOnce({ kind: 'discovery', result: { ok: true, value: [agent, { ...agent, agentId: 'codex' }] } })
  hooks.instructionState = 'inactive'
  hooks.updates.mockClear()
  AppShell()
  const cleanup = hooks.effects.at(-1)!()
  expect(pending[0].delay).toBe(2500)
  expect(hooks.updates.mock.calls.some(([value]) => value?.kind === 'ready')).toBe(false)
  pending.shift()!.callback()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(hooks.updates.mock.calls.some(([value]) => value?.kind === 'ready')).toBe(true)
  for (let item = 1; item <= 6; item += 1) {
    expect(hooks.updates.mock.calls.some(([value]) => Array.isArray(value) && value.some(entry => entry?.launch))).toBe(false)
    expect(pending[0].delay).toBe(450)
    expect(hooks.updates).not.toHaveBeenCalledWith(item)
    pending.shift()!.callback()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(hooks.updates).toHaveBeenCalledWith(item)
  }
  expect(pending).toHaveLength(0)
  expect(hooks.updates.mock.calls.some(([value]) => Array.isArray(value) && value.some(entry => entry?.launch))).toBe(true)
  cleanup?.()
})
