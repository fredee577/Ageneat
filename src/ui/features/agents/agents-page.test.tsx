import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { AgentsPage } from './agents-page'
import { agentConfig } from '../../../app/agent-config'
import type { LatestVersionCheck } from '../../../contracts/agent-version'

const hooks = vi.hoisted(() => ({ states: [] as unknown[], cursor: 0, effects: [] as Array<() => void | (() => void)> }))
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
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
  const { props } = node as ReactElement<{ className?: string; onClick?: () => void; children?: ReactNode }>
  return props.className === className ? props.onClick : findButton(props.children, className)
}

beforeEach(() => { hooks.states = []; hooks.cursor = 0; hooks.effects = [] })

it('重试后切换 Agent，不让旧请求覆盖当前版本', async () => {
  const pending: Array<(value: LatestVersionCheck) => void> = []
  const checkLatestVersion = vi.fn(() => new Promise<LatestVersionCheck>(resolve => pending.push(resolve)))
  const props = { config: agentConfig, load: vi.fn(), checkLatestVersion, onRevealConfigRoot: vi.fn(async () => true) }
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
