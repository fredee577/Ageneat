import { beforeEach, expect, it, vi } from 'vitest'
import type { ReactNode, ReactElement } from 'react'
import { ProjectConfigurationEditor as NewProjectPage } from './new-project-page'
import { ResourceList } from '../../components/resource-list'
import { ProjectWriteControls } from './project-write-controls'
import type { ConfigurationLibraryServices } from '../../../application/project-library'

const hooks = vi.hoisted(() => ({ setState: vi.fn(), ready: false, unavailableCount: 0 }))
const { setState } = hooks
beforeEach(() => { setState.mockClear(); hooks.ready = false; hooks.unavailableCount = 0 })

vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useEffect: vi.fn(), useCallback: (fn: unknown) => fn, useMemo: (fn: () => unknown) => fn(), useRef: (value: unknown) => ({ current: value }),
  useState: (initial: unknown) => [hooks.ready && initial && typeof initial === 'object' && 'status' in initial && initial.status === 'loading' ? { status: 'ready', catalog: { resources: [], ...(hooks.unavailableCount ? { unavailableCount: hooks.unavailableCount } : {}) } } : typeof initial === 'function' ? initial() : initial, setState],
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
function find(node: ReactNode, match: (element: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) return node.map(child => find(child, match)).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const element = node as ReactElement<Record<string, unknown>>
  return match(element) ? element : find(element.props.children as ReactNode, match)
}
it('用户编辑复用选择器，隐藏项目专属控件，保存不启动会话', async () => {
  const services: ConfigurationLibraryServices = { instructionTarget: () => '.claude/CLAUDE.md', prepareFolder: vi.fn(), loadResources: vi.fn(), preparePreset: vi.fn(), savePreset: vi.fn(), prepareProject: vi.fn(), applyProject: vi.fn(), pendingProject: vi.fn(), resumeProject: vi.fn(), resolveProjectConflicts: vi.fn() }
  const start = vi.fn()
  const onSaved = vi.fn()
  const tree = NewProjectPage({ loadApiKeyLibrary: vi.fn(), pinSettings: { load: vi.fn(), set: vi.fn() }, scope: 'user', initialProject: { agentId: 'claude', path: '/home/.claude' }, services, initialSessions: { hasHistory: vi.fn(), start }, onChooseProjectFolder: vi.fn(), onCancel: vi.fn(), onSaved })
  expect(find(tree, element => element.props.title === 'NEWPROJECT.MODEL')).toBeUndefined()
  const selector = find(tree, element => element.type === ResourceList)!
  expect((selector.props.categories as { id: string }[]).map(category => category.id)).toEqual(['preset', 'instruction', 'skill', 'plugin', 'mcp'])
  expect(find(tree, element => element.props.className === 'project-path-picker')).toBeUndefined()
  expect(find(tree, element => String(element.props.className).startsWith('project-git-ignore'))).toBeUndefined()
  const controls = find(tree, element => element.type === ProjectWriteControls)!
  expect(controls.props.readyToPrepare).toBe(false)
  ;(controls.props.onSaved as (result: unknown) => void)({ skippedSkills: [], startInitialSession: true })
  await Promise.resolve()
  expect(start).not.toHaveBeenCalled()
  expect(onSaved).not.toHaveBeenCalled()
  expect(setState).toHaveBeenCalledWith('applied')
})

it('项目列表进入配置保留目录并隐藏 API 分类，不启动初始会话', async () => {
  const start = vi.fn().mockResolvedValue('ready')
  const onSaved = vi.fn()
  const tree = NewProjectPage({ loadApiKeyLibrary: vi.fn(), pinSettings: { load: vi.fn(), set: vi.fn() }, initialProject: { agentId: 'claude', path: '/project' }, services: { instructionTarget: () => '.claude/CLAUDE.md' } as unknown as ConfigurationLibraryServices, initialSessions: { hasHistory: vi.fn(), start }, onChooseProjectFolder: vi.fn(), onCancel: vi.fn(), onSaved })
  expect(find(tree, element => element.props.title === 'NEWPROJECT.MODEL')).toBeUndefined()
  const selector = find(tree, element => element.type === ResourceList)!
  expect((selector.props.categories as { id: string }[]).some(category => category.id === 'api')).toBe(false)
  expect(find(tree, element => element.props.className === 'project-path-picker')).toBeDefined()
  const controls = find(tree, element => element.type === ProjectWriteControls)!
  ;(controls.props.onSaved as (result: unknown) => void)({ skippedSkills: [], startInitialSession: true })
  await Promise.resolve()
  expect(start).not.toHaveBeenCalled()
  expect(onSaved).not.toHaveBeenCalled()
  expect(setState).toHaveBeenCalledWith('applied')
})

it('选择 Home 后展示专用错误并保留原有目录', async () => {
  hooks.ready = true
  const error = { code: 'operationFailed', params: { reason: 'homeFolder' } }
  const prepareFolder = vi.fn(async () => ({ ok: false, error }))
  const tree = NewProjectPage({ loadApiKeyLibrary: vi.fn(), pinSettings: { load: vi.fn(), set: vi.fn() }, initialProject: { agentId: 'claude', path: '/project' }, services: { instructionTarget: () => '.claude/CLAUDE.md', prepareFolder } as unknown as ConfigurationLibraryServices, initialSessions: { hasHistory: vi.fn(), start: vi.fn() }, onChooseProjectFolder: async () => '/home/user', onCancel: vi.fn(), onSaved: vi.fn() })
  const picker = find(tree, element => element.props.className === 'project-path-picker')!
  ;(picker.props.onClick as () => void)()
  await vi.waitFor(() => expect(setState).toHaveBeenCalledWith(error))
  expect(prepareFolder).toHaveBeenCalledWith('/home/user', 'claude', { resources: [] })
  expect(setState).not.toHaveBeenCalledWith('/home/user')
})

it.each(['project', 'user'] as const)('Choose Resource 在 %s 范围静默跳过部分资源读取失败', scope => {
  hooks.ready = true
  hooks.unavailableCount = 1
  const tree = NewProjectPage({ loadApiKeyLibrary: vi.fn(), pinSettings: { load: vi.fn(), set: vi.fn() }, scope, initialProject: { agentId: 'claude', path: '/project' }, services: { instructionTarget: () => '.claude/CLAUDE.md' } as unknown as ConfigurationLibraryServices, initialSessions: { hasHistory: vi.fn(), start: vi.fn() }, onChooseProjectFolder: vi.fn(), onCancel: vi.fn(), onSaved: vi.fn() })
  expect(find(tree, element => element.type === ResourceList)).toBeDefined()
  expect(find(tree, element => element.props.title === 'newProject.unavailableResourcesTitle')).toBeUndefined()
})
