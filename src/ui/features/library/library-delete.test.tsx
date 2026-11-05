import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { LibraryPage, type LibraryPageProps } from './library-page'
import { ActionDialog } from '../../components/action-dialog'

const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, kind: 'preset' }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
  useContext: () => ({ current: null }),
  useState: (initial: unknown) => {
    const index = state.cursor++
    if (!(index in state.values)) state.values[index] = initial === 'skill' ? state.kind : typeof initial === 'object' && initial && 'items' in initial ? { items: [{ id: `${state.kind}/demo`, kind: state.kind, name: 'Demo', tags: [], description: '' }], unavailableCount: 0 } : initial
    return [state.values[index], (next: unknown) => { state.values[index] = typeof next === 'function' ? next(state.values[index]) : next }]
  },
}))
vi.mock('../../../app/development-diagnostics', () => ({ isDevelopmentDiagnostics: false }))
vi.mock('../projects/project-overview', () => ({ ManagedResources: () => null }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
function find(node: unknown, predicate: (element: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, any>> | undefined {
  if (Array.isArray(node)) return node.map(item => find(item, predicate)).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return
  const element = node as ReactElement<Record<string, unknown>>
  return predicate(element) ? element : Object.values(element.props).map(value => find(value, predicate)).find(Boolean)
}
beforeEach(() => { state.values = []; state.cursor = 0 })
it.each(['preset', 'apiKey'])('%s 删除必须确认，取消不写入', async kind => {
  state.kind = kind
  const removeEntry = vi.fn(async () => ({ ok: true as const, value: undefined }))
  const props = { removeEntry, instructionServices: {}, mcpServices: {}, agentConfig: { agents: {} }, onDirtyChange: vi.fn(), pinSettings: {}, load: async () => ({ ok: true, value: { items: [], unavailableCount: 0 } }) } as unknown as LibraryPageProps
  const render = () => { state.cursor = 0; return LibraryPage(props) }
  find(render(), element => element.props['aria-label'] === 'libraryPage.deleteResource')!.props.onClick()
  expect(removeEntry).not.toHaveBeenCalled()
  find(render(), element => element.type === ActionDialog)!.props.onClose()
  expect(find(render(), element => element.type === ActionDialog)).toBeUndefined()
  expect(removeEntry).not.toHaveBeenCalled()
  find(render(), element => element.props['aria-label'] === 'libraryPage.deleteResource')!.props.onClick()
  const dialog = find(render(), element => element.type === ActionDialog)!
  await find(dialog.props.footer, element => element.props.className === 'projects-clear-confirm')!.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(removeEntry).toHaveBeenCalledOnce()
  expect(find(render(), element => element.type === ActionDialog)).toBeUndefined()
})
