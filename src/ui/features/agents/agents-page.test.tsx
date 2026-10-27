import { ManagedResources } from '../projects/project-overview'
import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { AgentsPage } from './agents-page'
import { agentConfig } from '../../../app/agent-config'
import type { LatestVersionCheck } from '../../../contracts/agent-version'

const hooks = vi.hoisted(() => ({ states: [] as unknown[], cursor: 0, effects: [] as Array<() => void | (() => void)> }))
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useRef: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.states)) hooks.states[index] = { current: initial }
    return hooks.states[index]
  },
  useMemo: (create: () => unknown) => create(),
  useCallback: (callback: unknown) => callback,
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.states)) hooks.states[index] = initial
    return [hooks.states[index], (value: unknown) => {
      hooks.states[index] = typeof value === 'function' ? value(hooks.states[index]) : value
    }]
  },
  useEffect: (effect: () => void | (() => void)) => { hooks.effects.push(effect) },
}))
vi.mock('../../components/operation-error-modal', () => ({ OperationErrorModal: () => null }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

function findButton(node: ReactNode, className: string): (() => void) | undefined {
  if (Array.isArray(node)) return node.map(child => findButton(child, className)).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const { props } = node as ReactElement<{ className?: string; onClick?: () => void; children?: ReactNode; actions?: ReactNode }>
  return props.className === className ? props.onClick : findButton([props.children, props.actions], className)
}

const backupProps = { backupDirectory: '/home/.ageneat/backups', onOpenBackupDirectory: vi.fn(async () => ({ ok: true as const, value: undefined })) }

beforeEach(() => { hooks.states = []; hooks.cursor = 0; hooks.effects = [] })

it('重试后切换 Agent，不让旧请求覆盖当前版本', async () => {
  const pending: Array<(value: LatestVersionCheck) => void> = []
  const checkLatestVersion = vi.fn(() => new Promise<LatestVersionCheck>(resolve => pending.push(resolve)))
  const props = { ...backupProps, config: agentConfig, load: vi.fn(), checkLatestVersion, onRevealConfigRoot: vi.fn(async () => true) }
  const render = () => {
    hooks.cursor = 0
    hooks.effects = []
    return AgentsPage(props)
  }
  render()
  const stopInitial = hooks.effects.at(-1)!()
  pending[0]!({ status: 'failed' })
  await Promise.resolve()
  const tree = render()
  findButton(tree, 'agents-details__retry')!()
  if (typeof stopInitial === 'function') stopInitial()
  render()
  const stopRetry = hooks.effects.at(-1)!()
  expect(checkLatestVersion).toHaveBeenCalledTimes(2)

  hooks.states[0] = 'codex'
  if (typeof stopRetry === 'function') stopRetry()
  render()
  hooks.effects.at(-1)!()
  expect(checkLatestVersion).toHaveBeenLastCalledWith('codex')
  pending[2]!({ status: 'available', version: '2.0.0' })
  await Promise.resolve()
  pending[1]!({ status: 'available', version: '1.0.0' })
  await Promise.resolve()
  expect(hooks.states[2]).toEqual({ status: 'available', version: '2.0.0' })
})

it('Edit 传递当前 Agent 与已发现的配置目录', () => {
  hooks.states[0] = 'codex'
  hooks.states[1] = { codex: { configRoot: '/home/.codex', editions: {} } }
  const onEdit = vi.fn()
  const tree = AgentsPage({ ...backupProps, config: agentConfig, load: vi.fn(), checkLatestVersion: vi.fn(), onRevealConfigRoot: vi.fn(), onEdit })
  findButton(tree, 'agents-content__edit')!()
  expect(onEdit).toHaveBeenCalledWith('codex', '/home/.codex')
})

it('切换 Agent 后不让较晚返回的旧概览覆盖当前配置', async () => {
  const pending: Array<(value: { ok: true; value: [] }) => void> = []
  const loadOverview = vi.fn(() => new Promise<{ ok: true; value: [] }>(resolve => pending.push(resolve)))
  const props = { ...backupProps, config: agentConfig, load: vi.fn(), checkLatestVersion: vi.fn(), onRevealConfigRoot: vi.fn(), loadOverview }
  const render = () => { hooks.cursor = 0; hooks.effects = []; return AgentsPage(props) }
  render()
  const stop = hooks.effects[3]()
  hooks.states[0] = 'codex'
  if (typeof stop === 'function') stop()
  render()
  hooks.effects[3]()
  pending[1]({ ok: true, value: [] })
  await Promise.resolve()
  pending[0]({ ok: true, value: [] })
  await Promise.resolve()
  expect(hooks.states[5]).toEqual({ agentId: 'codex', resources: [] })
})

it('有效空 Lock 的概览展示资源区域，未加载或其他 Agent 的结果不展示', () => {
  const props = { ...backupProps, config: agentConfig, load: vi.fn(), checkLatestVersion: vi.fn(), onRevealConfigRoot: vi.fn() }
  const hasResources = (node: ReactNode): boolean => {
    if (Array.isArray(node)) return node.some(hasResources)
    if (!node || typeof node !== 'object' || !('props' in node)) return false
    const element = node as ReactElement<{ resources?: unknown[]; children?: ReactNode }>
    return element.type === ManagedResources || hasResources(element.props.children)
  }
  hooks.states[0] = 'claude'
  for (const [overview, expected] of [
    [null, false],
    [{ agentId: 'codex', resources: [] }, false],
    [{ agentId: 'claude', resources: [] }, true],
  ] as const) {
    hooks.cursor = 0
    hooks.states[5] = overview
    expect(hasResources(AgentsPage(props))).toBe(expected)
  }
})

it('切换卡片重新检测命令，忽略旧卡片延迟结果', async () => {
  type Check = import('../../../application/check-agent-launch').LaunchCommandCheck
  const pending: Array<(value: Check) => void> = []
  const checkLaunchCommand = vi.fn(() => new Promise<Check>(resolve => pending.push(resolve)))
  const props = { ...backupProps, config: agentConfig, load: vi.fn(), checkLatestVersion: vi.fn(), onRevealConfigRoot: vi.fn(), checkLaunchCommand }
  const render = () => { hooks.cursor = 0; hooks.effects = []; return AgentsPage(props) }
  hooks.states[9] = true
  render()
  const stop = hooks.effects[4]()
  expect(checkLaunchCommand).toHaveBeenLastCalledWith('claude', null, false)
  hooks.states[0] = 'codex'
  if (typeof stop === 'function') stop()
  render()
  hooks.effects[4]()
  expect(checkLaunchCommand).toHaveBeenLastCalledWith('codex', null, false)
  pending[1]({ command: 'codex', commandPath: '/bin/codex', status: 'available' })
  await Promise.resolve()
  pending[0]({ command: 'claude', commandPath: null, status: 'commandNotFound' })
  await Promise.resolve()
  expect(hooks.states[6]).toEqual({ agentId: 'codex', result: { command: 'codex', commandPath: '/bin/codex', status: 'available' } })
})
