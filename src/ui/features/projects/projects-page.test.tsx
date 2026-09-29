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
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const effects: Array<() => void | (() => void)> = []
const cachedResult: ProjectDiscoveryResult = { projects: [], incomplete: false }

function findByClass(node: unknown, className: string): { props: Record<string, unknown> } | undefined {
  if (!node || typeof node !== 'object') return undefined
  const element = node as { props?: Record<string, unknown> }
  if (typeof element.props?.className === 'string' && element.props.className.split(/\s+/).includes(className)) return element as { props: Record<string, unknown> }
  const children = element.props?.children
  return Array.isArray(children) ? children.map((child) => findByClass(child, className)).find(Boolean) : findByClass(children, className)
}

describe('项目列表缓存', () => {
  beforeEach(() => { effects.length = 0 })

  it('开发模式重复执行 Effect 后仍会完成首次加载', async () => {
    const load = vi.fn(async () => cachedResult)
    const onCache = vi.fn()
    ProjectsPage({
      cachedResult: null,
      filterSettingsReady: true,
      uiState: { agentFilter: 'all', selectedProjectId: null },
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
      uiState: { agentFilter: 'all', selectedProjectId: null },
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
    const project = { id: 'claudeCli:/project', agentId: 'claudeCli' as const, source: 'test', path: '/project', sessionIds: [], name: 'project', sessionCount: 0, managed: true }
    const page = ProjectsPage({
      cachedResult: { projects: [project], incomplete: false },
      filterSettingsReady: true,
      uiState: { agentFilter: 'all', selectedProjectId: project.id },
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
