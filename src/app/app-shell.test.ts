import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const hooks = vi.hoisted(() => ({
  instructionState: 'inactive' as 'inactive' | 'active' | 'done',
  effects: [] as Array<() => void | (() => void)>,
  discover: vi.fn(async () => ({ kind: 'discovery', result: { ok: true, value: [] } })),
}))

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useState: (initial: unknown) => [
    initial === 'checking' ? 'initialization'
      : initial === 'inactive' ? hooks.instructionState
      : typeof initial === 'function' ? initial() : initial,
    vi.fn(),
  ],
  useMemo: (create: () => unknown) => create(),
  useRef: (current: unknown) => ({ current }),
  useEffect: (effect: () => void | (() => void)) => { hooks.effects.push(effect) },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../application/initialization-workflow', async (importOriginal) => ({
  ...await importOriginal<typeof import('../application/initialization-workflow')>(),
  discoverInitializationAgents: hooks.discover,
}))

let AppShell: typeof import('./app-shell').AppShell

beforeAll(async () => {
  vi.stubGlobal('window', {
    location: { protocol: 'http:', hostname: 'localhost', port: '1420' },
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
    const cleanup = hooks.effects[2]()
    expect(hooks.discover).toHaveBeenCalledTimes(state === 'inactive' ? 1 : 0)
    cleanup?.()
  })
})
