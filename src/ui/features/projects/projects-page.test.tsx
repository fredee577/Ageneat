import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectsPage } from './projects-page'
import type { ProjectDiscoveryResult } from '../../../contracts/project-discovery'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (effect: () => void | (() => void)) => { effects.push(effect) },
  useCallback: <T extends (...args: never[]) => unknown>(callback: T) => callback,
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => [typeof initial === 'function' ? initial() : initial, vi.fn()],
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en-US' }, t: (key: string) => key }) }))

const effects: Array<() => void | (() => void)> = []
const cachedResult: ProjectDiscoveryResult = { projects: [], incomplete: false }

function findByClass(node: unknown, className: string): { props: Record<string, unknown> } | undefined {
  if (!node || typeof node !== 'object') return undefined
  const element = node as { props?: Record<string, unknown> }
  if (typeof element.props?.className === 'string' && element.props.className.split(/\s+/).includes(className)) return element as { props: Record<string, unknown> }
  return [element.props?.children, element.props?.actions].flat().map(child => findByClass(child, className)).find(Boolean)
}

describe('项目列表缓存', () => {
  beforeEach(() => { effects.length = 0 })

  it('开发模式重复执行 Effect 后仍会完成首次加载', async () => {
    const load = vi.fn(async () => cachedResult)
    const onCache = vi.fn()
    ProjectsPage({
      cachedResult: null,
      filterSettingsReady: true,
      uiState: { hiddenProjectIds: [], projectHighlights: {}, agentFilter: 'all', selectedProjectId: null },
      uiStateReady: true,
      onUiStateChange: vi.fn(),
      onCache,
      onClearSessionCache: vi.fn(),
      onSessionCache: vi.fn(),
      onEditProject: vi.fn(),
      onNewProject: vi.fn(),
      onRevealProjectFolder: vi.fn(async () => true),
      filterStates: {},
      onFilterStateChange: vi.fn(async () => true),
      services: { agentIds: [], filters: [], load },
      sessionCache: new Map(),
      sessionCacheVersion: 0,
      sessions: { load: vi.fn(), remove: vi.fn(), resume: vi.fn(), startNew: vi.fn() },
    })

    const unmountGuard = effects[0]()
    const loadEffect = effects[1]()
    unmountGuard?.()
    loadEffect?.()
    effects[0]()
    effects[1]()
    await Promise.resolve()

    expect(load).toHaveBeenCalledTimes(1)
    expect(onCache).toHaveBeenCalledWith(cachedResult)
  })

  it('重新进入时使用内存结果，点击刷新才重新扫描', async () => {
    const load = vi.fn(async () => cachedResult)
    const page = ProjectsPage({
      cachedResult,
      filterSettingsReady: true,
      uiState: { hiddenProjectIds: [], projectHighlights: {}, agentFilter: 'all', selectedProjectId: null },
      uiStateReady: true,
      onUiStateChange: vi.fn(),
      onCache: vi.fn(),
      onClearSessionCache: vi.fn(),
      onSessionCache: vi.fn(),
      onEditProject: vi.fn(),
      onNewProject: vi.fn(),
      onRevealProjectFolder: vi.fn(async () => true),
      filterStates: {},
      onFilterStateChange: vi.fn(async () => true),
      services: { agentIds: [], filters: [], load },
      sessionCache: new Map(),
      sessionCacheVersion: 0,
      sessions: { load: vi.fn(), remove: vi.fn(), resume: vi.fn(), startNew: vi.fn() },
    })

    effects.pop()?.()
    expect(load).not.toHaveBeenCalled()

    const refresh = findByClass(page, 'projects-refresh')
    expect(refresh).toBeDefined()
    ;(refresh!.props.onClick as () => void)()
    await Promise.resolve()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('仅为受 Ageneat 管理且具有路径的项目显示配置删除入口', () => {
    const project = { id: 'claude:/project', agentId: 'claude' as const, source: 'test', path: '/project', sessionIds: [], name: 'project', sessionCount: 0, managed: true }
    const page = ProjectsPage({
      cachedResult: { projects: [project], incomplete: false },
      filterSettingsReady: true,
      uiState: { hiddenProjectIds: [], projectHighlights: {}, agentFilter: 'all', selectedProjectId: project.id },
      uiStateReady: true,
      onUiStateChange: vi.fn(), onCache: vi.fn(), onClearSessionCache: vi.fn(), onSessionCache: vi.fn(),
      onEditProject: vi.fn(), onNewProject: vi.fn(), onRevealProjectFolder: vi.fn(async () => true),
      filterStates: {}, onFilterStateChange: vi.fn(async () => true),
      services: { agentIds: [], filters: [], load: vi.fn(async () => ({ projects: [project], incomplete: false })) },
      projectLibrary: { inspectProjectClear: vi.fn(), clearProject: vi.fn() } as never,
      sessionCache: new Map(), sessionCacheVersion: 0, sessions: { load: vi.fn(), remove: vi.fn(), resume: vi.fn(), startNew: vi.fn() },
    })
    expect(findByClass(page, 'projects-overview-clear')).toBeDefined()
  })
})

it('隐藏仅过滤展示，刷新选择跳过隐藏项目并保留偏好', async () => {
  const hiddenProject = { id: 'codex:/hidden', agentId: 'codex' as const, source: 'test', path: '/hidden', sessionIds: [], name: 'hidden', sessionCount: 2 }
  const visibleProject = { ...hiddenProject, id: 'codex:/visible', path: '/visible', name: 'visible', sessionCount: 3 }
  const result = { projects: [hiddenProject, visibleProject], incomplete: false }
  const onUiStateChange = vi.fn(async () => true)
  const onCache = vi.fn()
  const load = vi.fn(async () => result)
  effects.length = 0
  const page = ProjectsPage({
    highlightStyles: { highlight1: 'bold', highlight2: 'green' },
    cachedResult: result, filterSettingsReady: true, uiStateReady: true,
    uiState: { agentFilter: 'all', selectedProjectId: hiddenProject.id, hiddenProjectIds: [hiddenProject.id], projectHighlights: { [visibleProject.id]: 'highlight1' } },
    onUiStateChange, onCache, onClearSessionCache: vi.fn(), onSessionCache: vi.fn(), onEditProject: vi.fn(), onNewProject: vi.fn(), onRevealProjectFolder: vi.fn(async () => true),
    filterStates: {}, onFilterStateChange: vi.fn(async () => true), services: { agentIds: [], filters: [], load },
    sessionCache: new Map(), sessionCacheVersion: 0, sessions: { load: vi.fn(), remove: vi.fn(), resume: vi.fn(), startNew: vi.fn() },
  })
  const list = findByClass(page, 'projects-list')!
  const items = list.props.items as Array<{ id: string; trailing?: unknown; action?: unknown; label: unknown }>
  expect(items.map(item => item.id)).toEqual([visibleProject.id])
  expect(items[0].trailing).toBeUndefined()
  expect(items[0].action).toBeDefined()
  expect(findByClass(items[0].label, 'project-highlight--bold')).toBeDefined()
  effects[1]()
  expect(onUiStateChange).toHaveBeenCalledWith(expect.objectContaining({ selectedProjectId: visibleProject.id, hiddenProjectIds: [hiddenProject.id], projectHighlights: { [visibleProject.id]: 'highlight1' } }))
  expect(onCache).toHaveBeenCalledWith(result)
  expect(load).not.toHaveBeenCalled()
  const action = items[0].action as { props: { onHighlight: (level: 'highlight1' | 'highlight2') => void; onHide: () => void } }
  action.props.onHighlight('highlight1')
  await Promise.resolve()
  expect(onUiStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ projectHighlights: {}, hiddenProjectIds: [hiddenProject.id] }))
  action.props.onHighlight('highlight2')
  await Promise.resolve()
  expect(onUiStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ projectHighlights: { [visibleProject.id]: 'highlight2' } }))
  action.props.onHide()
  await Promise.resolve()
  expect(onUiStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ hiddenProjectIds: [hiddenProject.id, visibleProject.id] }))
})

it('项目列表刷新完成后作废自动发现轮次', async () => {
  const invalidate = vi.fn()
  const load = vi.fn(async () => ({ projects: [], incomplete: false }))
  const page = ProjectsPage({
    autoImportEnabled: true, cachedResult: { projects: [], incomplete: false }, filterSettingsReady: true, uiStateReady: true,
    uiState: { agentFilter: 'all', selectedProjectId: null, hiddenProjectIds: [], projectHighlights: {} },
    onUiStateChange: vi.fn(async () => true), onCache: vi.fn(), onClearSessionCache: vi.fn(), onSessionCache: vi.fn(), onEditProject: vi.fn(), onNewProject: vi.fn(), onRevealProjectFolder: vi.fn(async () => true),
    filterStates: {}, onFilterStateChange: vi.fn(async () => true), services: { agentIds: [], filters: [], load },
    projectLibrary: { autoImport: { invalidate } } as unknown as import('../../../application/project-library').ProjectLibraryServices,
    sessionCache: new Map(), sessionCacheVersion: 0, sessions: { load: vi.fn(), remove: vi.fn(), resume: vi.fn(), startNew: vi.fn() },
  })
  const button = findByClass(page, 'projects-refresh')!
  ;(button.props.onClick as () => void)()
  for (let i = 0; i < 5; i++) await Promise.resolve()
  expect(load).toHaveBeenCalledOnce(); expect(invalidate).toHaveBeenCalledOnce()
})
